//! Container runtime: talks to the Docker Engine API over its local unix socket (never via shell
//! commands built from user input). Customer containers are hardened and resource-limited.

use anyhow::{anyhow, Context, Result};
use bollard::container::{
    Config as CConfig, CreateContainerOptions, LogOutput, RemoveContainerOptions,
    StopContainerOptions,
};
use bollard::exec::{CreateExecOptions, ResizeExecOptions, StartExecOptions, StartExecResults};
use bollard::image::CreateImageOptions;
use bollard::models::{HostConfig, ResourcesUlimits, RestartPolicy, RestartPolicyNameEnum};
use bollard::network::CreateNetworkOptions;
use bollard::volume::CreateVolumeOptions;
use bollard::Docker;
use futures::{Stream, StreamExt};
use std::collections::HashMap;
use std::pin::Pin;
use tokio::io::AsyncWrite;

use crate::config::Config;

#[derive(Clone)]
pub struct Runtime {
    pub docker: Docker,
    runtime: Option<String>,
    storage_quota: bool,
}

pub struct Spec<'a> {
    pub instance_id: i64,
    pub user_id: i64,
    pub hostname: &'a str,
    pub image: &'a str,
    pub cpu_milli: i64,
    pub mem_mb: i64,
    pub disk_gb: i64,
}

pub type OutStream = Pin<Box<dyn Stream<Item = Result<LogOutput, bollard::errors::Error>> + Send>>;
pub type InWriter = Pin<Box<dyn AsyncWrite + Send>>;

/// Keeps PID 1 alive cheaply in any distro (busybox or coreutils) and exits on SIGTERM.
const KEEPALIVE: &str = "trap 'exit 0' TERM INT; while :; do sleep 3600 & wait $!; done";

pub const LOGIN_SHELL: &str = "cd /root 2>/dev/null || cd /; \
if command -v bash >/dev/null 2>&1; then exec bash -l; \
elif command -v zsh >/dev/null 2>&1; then exec zsh -l; else exec sh -l; fi";

pub const SFTP_SERVER: &str = "for p in /usr/lib/openssh/sftp-server /usr/libexec/openssh/sftp-server \
/usr/lib/ssh/sftp-server /usr/libexec/sftp-server /usr/lib/sftp-server; do [ -x \"$p\" ] && exec \"$p\"; done; \
echo 'sftp-server is not installed in this instance (e.g. apt install openssh-sftp-server / dnf install openssh-server)' >&2; exit 127";

impl Runtime {
    pub fn connect(cfg: &Config) -> Result<Runtime> {
        let docker = Docker::connect_with_local_defaults().context("connecting to Docker socket")?;
        Ok(Runtime { docker, runtime: cfg.docker_runtime.clone(), storage_quota: cfg.storage_quota })
    }

    pub fn container_name(instance_id: i64) -> String {
        format!("nx-{instance_id}")
    }

    pub async fn image_present(&self, image: &str) -> bool {
        self.docker.inspect_image(image).await.is_ok()
    }

    pub async fn pull(&self, image: &str) -> Result<()> {
        if self.image_present(image).await {
            return Ok(());
        }
        let mut s = self.docker.create_image(
            Some(CreateImageOptions { from_image: image, ..Default::default() }),
            None,
            None,
        );
        while let Some(r) = s.next().await {
            r.with_context(|| format!("pulling {image}"))?;
        }
        Ok(())
    }

    async fn ensure_network(&self, user_id: i64) -> Result<String> {
        let name = format!("nx-net-u{user_id}");
        if self.docker.inspect_network::<String>(&name, None).await.is_ok() {
            return Ok(name);
        }
        let mut labels = HashMap::new();
        labels.insert("nexshell.user".to_string(), user_id.to_string());
        let mut options = HashMap::new();
        options.insert("com.docker.network.bridge.name".to_string(), format!("nxbr{user_id}"));
        let r = self
            .docker
            .create_network(CreateNetworkOptions {
                name: name.clone(),
                check_duplicate: true,
                driver: "bridge".to_string(),
                labels,
                options,
                ..Default::default()
            })
            .await;
        if let Err(e) = r {
            // concurrent creation is fine
            if self.docker.inspect_network::<String>(&name, None).await.is_err() {
                return Err(anyhow!("creating network: {e}"));
            }
        }
        Ok(name)
    }

    pub async fn create(&self, spec: &Spec<'_>) -> Result<String> {
        self.pull(spec.image).await?;
        let net = self.ensure_network(spec.user_id).await?;
        let vol = format!("nx-vol-{}", spec.instance_id);
        let mut vlabels = HashMap::new();
        vlabels.insert("nexshell.instance".to_string(), spec.instance_id.to_string());
        self.docker
            .create_volume(CreateVolumeOptions {
                name: vol.clone(),
                driver: "local".to_string(),
                labels: vlabels,
                ..Default::default()
            })
            .await
            .context("creating volume")?;

        let mut labels = HashMap::new();
        labels.insert("nexshell.instance".to_string(), spec.instance_id.to_string());
        labels.insert("nexshell.user".to_string(), spec.user_id.to_string());

        let mem = spec.mem_mb * 1024 * 1024;
        let storage_opt = if self.storage_quota {
            let mut m = HashMap::new();
            m.insert("size".to_string(), format!("{}G", spec.disk_gb));
            Some(m)
        } else {
            None
        };
        let caps = [
            "CHOWN", "DAC_OVERRIDE", "FOWNER", "FSETID", "KILL", "SETGID", "SETUID",
            "NET_BIND_SERVICE", "SYS_CHROOT", "AUDIT_WRITE", "SETFCAP",
        ];
        let host = HostConfig {
            memory: Some(mem),
            memory_swap: Some(mem),
            nano_cpus: Some(spec.cpu_milli * 1_000_000),
            pids_limit: Some(512),
            cap_drop: Some(vec!["ALL".into()]),
            cap_add: Some(caps.iter().map(|s| s.to_string()).collect()),
            security_opt: Some(vec!["no-new-privileges:true".into()]),
            init: Some(true),
            runtime: self.runtime.clone(),
            binds: Some(vec![format!("{vol}:/root")]),
            network_mode: Some(net),
            restart_policy: Some(RestartPolicy {
                name: Some(RestartPolicyNameEnum::UNLESS_STOPPED),
                maximum_retry_count: None,
            }),
            storage_opt,
            ulimits: Some(vec![ResourcesUlimits {
                name: Some("nofile".into()),
                soft: Some(4096),
                hard: Some(8192),
            }]),
            ..Default::default()
        };
        let cfg = CConfig {
            image: Some(spec.image.to_string()),
            hostname: Some(spec.hostname.to_string()),
            cmd: Some(vec!["/bin/sh".into(), "-c".into(), KEEPALIVE.into()]),
            env: Some(vec!["TERM=xterm-256color".into(), "LANG=C.UTF-8".into()]),
            labels: Some(labels),
            host_config: Some(host),
            ..Default::default()
        };
        let name = Self::container_name(spec.instance_id);
        let created = self
            .docker
            .create_container(Some(CreateContainerOptions { name: name.as_str(), platform: None }), cfg)
            .await
            .context("creating container")?;
        self.docker
            .start_container::<String>(&created.id, None)
            .await
            .context("starting container")?;
        Ok(created.id)
    }

    pub async fn start(&self, id: &str) -> Result<()> {
        self.docker.start_container::<String>(id, None).await?;
        Ok(())
    }

    pub async fn stop(&self, id: &str) -> Result<()> {
        match self.docker.stop_container(id, Some(StopContainerOptions { t: 5 })).await {
            Ok(_) => Ok(()),
            Err(bollard::errors::Error::DockerResponseServerError { status_code: 304, .. }) => Ok(()),
            Err(e) => Err(e.into()),
        }
    }

    pub async fn remove(&self, instance_id: i64, id: Option<&str>) -> Result<()> {
        if let Some(id) = id {
            let _ = self
                .docker
                .remove_container(id, Some(RemoveContainerOptions { force: true, v: true, ..Default::default() }))
                .await;
        }
        let _ = self.docker.remove_volume(&format!("nx-vol-{instance_id}"), None).await;
        Ok(())
    }

    pub async fn is_running(&self, id: &str) -> bool {
        match self.docker.inspect_container(id, None).await {
            Ok(c) => c.state.and_then(|s| s.running).unwrap_or(false),
            Err(_) => false,
        }
    }

    /// Start an attached exec. Returns (exec_id, output, input).
    pub async fn exec(
        &self,
        container: &str,
        script: &str,
        tty: bool,
        size: Option<(u16, u16)>,
        extra_env: Vec<String>,
    ) -> Result<(String, OutStream, InWriter)> {
        let mut env = vec!["TERM=xterm-256color".to_string(), "LANG=C.UTF-8".to_string(), "HOME=/root".to_string()];
        env.extend(extra_env);
        let ex = self
            .docker
            .create_exec(
                container,
                CreateExecOptions::<String> {
                    attach_stdin: Some(true),
                    attach_stdout: Some(true),
                    attach_stderr: Some(true),
                    tty: Some(tty),
                    env: Some(env),
                    cmd: Some(vec!["/bin/sh".into(), "-c".into(), script.to_string()]),
                    working_dir: Some("/root".into()),
                    ..Default::default()
                },
            )
            .await
            .context("creating exec")?;
        let started = self
            .docker
            .start_exec(&ex.id, Some(StartExecOptions { detach: false, tty, output_capacity: Some(32 * 1024) }))
            .await
            .context("starting exec")?;
        match started {
            StartExecResults::Attached { output, input } => {
                if let Some((cols, rows)) = size {
                    let _ = self.resize(&ex.id, cols, rows).await;
                }
                Ok((ex.id, output, input))
            }
            StartExecResults::Detached => Err(anyhow!("exec detached unexpectedly")),
        }
    }

    pub async fn resize(&self, exec_id: &str, cols: u16, rows: u16) -> Result<()> {
        if cols == 0 || rows == 0 {
            return Ok(());
        }
        self.docker
            .resize_exec(exec_id, ResizeExecOptions { width: cols.min(1000), height: rows.min(500) })
            .await?;
        Ok(())
    }

    pub async fn exec_exit_code(&self, exec_id: &str) -> Option<i64> {
        self.docker.inspect_exec(exec_id).await.ok().and_then(|i| i.exit_code)
    }
}
