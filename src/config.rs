//! Configuration from environment variables (see .env.example).

use std::env;

#[derive(Clone, Debug)]
pub struct Config {
    pub listen: String,
    pub ssh_listen: String,
    pub data_dir: String,
    pub public_url: String,
    pub ssh_host: String,
    pub ssh_port: u16,
    pub cookie_secure: bool,
    pub admin_email: Option<String>,
    pub signup_credit_inr: i64,
    pub docker_runtime: Option<String>,
    pub storage_quota: bool,
    pub host_reserve_mb: i64,
    pub cpu_overcommit: f64,
    pub max_active_terminals: usize,
    pub max_terminals_per_user: usize,
    pub max_instances_per_user: i64,
    pub terminal_idle_timeout: u64,
    // pricing in paise per hour
    pub price_vcpu_hour: i64,
    pub price_gb_ram_hour: i64,
    pub price_gb_disk_hour: i64,
    pub price_platform_hour: i64,
    // payments
    pub razorpay_key_id: Option<String>,
    pub razorpay_key_secret: Option<String>,
    pub razorpay_webhook_secret: Option<String>,
    pub stripe_secret_key: Option<String>,
    pub stripe_webhook_secret: Option<String>,
}

fn s(k: &str, d: &str) -> String {
    env::var(k).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| d.to_string())
}
fn o(k: &str) -> Option<String> {
    env::var(k).ok().filter(|v| !v.trim().is_empty())
}
fn n<T: std::str::FromStr>(k: &str, d: T) -> T {
    env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d)
}

impl Config {
    pub fn from_env() -> Config {
        let public_url = s("PUBLIC_URL", "http://localhost:8080");
        let default_ssh_host = public_url
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .split([':', '/'])
            .next()
            .unwrap_or("localhost")
            .to_string();
        Config {
            listen: s("LISTEN", "127.0.0.1:8080"),
            ssh_listen: s("SSH_LISTEN", "0.0.0.0:2222"),
            data_dir: s("DATA_DIR", "/var/lib/nexshell"),
            ssh_host: s("SSH_PUBLIC_HOST", &default_ssh_host),
            ssh_port: n("SSH_PUBLIC_PORT", 2222),
            cookie_secure: public_url.starts_with("https://"),
            public_url,
            admin_email: o("ADMIN_EMAIL").map(|e| e.to_lowercase()),
            signup_credit_inr: n("SIGNUP_CREDIT_INR", 0),
            docker_runtime: o("DOCKER_RUNTIME"),
            storage_quota: n("STORAGE_QUOTA", 0) == 1,
            host_reserve_mb: n("HOST_RESERVE_MB", 450),
            cpu_overcommit: n("CPU_OVERCOMMIT", 1.0),
            max_active_terminals: n("MAX_ACTIVE_TERMINALS", 20),
            max_terminals_per_user: n("MAX_TERMINALS_PER_USER", 3),
            max_instances_per_user: n("MAX_INSTANCES_PER_USER", 3),
            terminal_idle_timeout: n("TERMINAL_IDLE_TIMEOUT", 900),
            price_vcpu_hour: n("PRICE_VCPU_HOUR_PAISE", 100),
            price_gb_ram_hour: n("PRICE_GB_RAM_HOUR_PAISE", 50),
            price_gb_disk_hour: n("PRICE_GB_DISK_HOUR_PAISE", 1),
            price_platform_hour: n("PRICE_PLATFORM_HOUR_PAISE", 5),
            razorpay_key_id: o("RAZORPAY_KEY_ID"),
            razorpay_key_secret: o("RAZORPAY_KEY_SECRET"),
            razorpay_webhook_secret: o("RAZORPAY_WEBHOOK_SECRET"),
            stripe_secret_key: o("STRIPE_SECRET_KEY"),
            stripe_webhook_secret: o("STRIPE_WEBHOOK_SECRET"),
        }
    }

    /// Hourly prices in milli-paise: (running, stopped). Stopped instances pay only for disk.
    pub fn prices_mp(&self, cpu_milli: i64, mem_mb: i64, disk_gb: i64) -> (i64, i64) {
        let disk = disk_gb * self.price_gb_disk_hour * 1000;
        let run = cpu_milli * self.price_vcpu_hour
            + mem_mb * self.price_gb_ram_hour * 1000 / 1024
            + disk
            + self.price_platform_hour * 1000;
        (run, disk)
    }
}

pub struct ImageSpec {
    pub key: &'static str,
    pub label: &'static str,
    pub reference: &'static str,
    pub family: &'static str,
    pub min_mem_mb: i64,
    pub arm64: bool,
}

/// Verified OCI images. Pulled on first use, then shared (read-only layers) by every instance.
pub const IMAGES: &[ImageSpec] = &[
    ImageSpec { key: "ubuntu-24.04", label: "Ubuntu 24.04 LTS", reference: "docker.io/library/ubuntu:24.04", family: "ubuntu", min_mem_mb: 128, arm64: true },
    ImageSpec { key: "ubuntu-22.04", label: "Ubuntu 22.04 LTS", reference: "docker.io/library/ubuntu:22.04", family: "ubuntu", min_mem_mb: 128, arm64: true },
    ImageSpec { key: "debian-12", label: "Debian 12", reference: "docker.io/library/debian:12", family: "debian", min_mem_mb: 128, arm64: true },
    ImageSpec { key: "alpine-3.20", label: "Alpine Linux 3.20", reference: "docker.io/library/alpine:3.20", family: "alpine", min_mem_mb: 128, arm64: true },
    ImageSpec { key: "fedora-41", label: "Fedora 41", reference: "docker.io/library/fedora:41", family: "fedora", min_mem_mb: 256, arm64: true },
    ImageSpec { key: "centos-stream-9", label: "CentOS Stream 9", reference: "quay.io/centos/centos:stream9", family: "centos", min_mem_mb: 256, arm64: true },
    ImageSpec { key: "rocky-9", label: "Rocky Linux 9", reference: "docker.io/library/rockylinux:9", family: "rocky", min_mem_mb: 256, arm64: true },
    ImageSpec { key: "alma-9", label: "AlmaLinux 9", reference: "docker.io/library/almalinux:9", family: "alma", min_mem_mb: 256, arm64: true },
    ImageSpec { key: "oracle-9", label: "Oracle Linux 9", reference: "docker.io/library/oraclelinux:9", family: "oracle", min_mem_mb: 256, arm64: true },
    ImageSpec { key: "opensuse-15.6", label: "openSUSE Leap 15.6", reference: "docker.io/opensuse/leap:15.6", family: "opensuse", min_mem_mb: 256, arm64: true },
    ImageSpec { key: "arch", label: "Arch Linux", reference: "docker.io/library/archlinux:latest", family: "arch", min_mem_mb: 256, arm64: false },
    ImageSpec { key: "nixos", label: "NixOS (nix)", reference: "docker.io/nixos/nix:latest", family: "nixos", min_mem_mb: 256, arm64: true },
];

pub fn image(key: &str) -> Option<&'static ImageSpec> {
    IMAGES.iter().find(|i| i.key == key)
}

pub const CPU_CHOICES: &[i64] = &[250, 500, 1000, 2000];
pub const MEM_CHOICES: &[i64] = &[128, 256, 512, 1024, 2048, 4096];
pub const DISK_CHOICES: &[i64] = &[2, 5, 10, 20];
