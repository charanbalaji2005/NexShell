//! Host metrics straight from /proc (no Prometheus needed on a 1 GB box).

use serde_json::json;

fn read(p: &str) -> String {
    std::fs::read_to_string(p).unwrap_or_default()
}

fn kv_kb(text: &str, key: &str) -> i64 {
    text.lines()
        .find(|l| l.starts_with(key))
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|v| v.parse().ok())
        .unwrap_or(0)
}

/// (MemTotal MB, MemAvailable MB)
pub fn meminfo_mb() -> (i64, i64) {
    let m = read("/proc/meminfo");
    (kv_kb(&m, "MemTotal:") / 1024, kv_kb(&m, "MemAvailable:") / 1024)
}

pub fn ncpu() -> usize {
    std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1)
}

pub fn self_rss_mb() -> f64 {
    kv_kb(&read("/proc/self/status"), "VmRSS:") as f64 / 1024.0
}

pub fn loadavg() -> Vec<f64> {
    read("/proc/loadavg").split_whitespace().take(3).filter_map(|v| v.parse().ok()).collect()
}

pub fn disk(path: &str) -> (u64, u64) {
    // df is invoked with a fixed argument list; no user input reaches it.
    let out = std::process::Command::new("df").args(["-Pk", path]).output();
    if let Ok(o) = out {
        let s = String::from_utf8_lossy(&o.stdout);
        if let Some(l) = s.lines().nth(1) {
            let f: Vec<&str> = l.split_whitespace().collect();
            if f.len() >= 4 {
                let total = f[1].parse::<u64>().unwrap_or(0) / 1024;
                let avail = f[3].parse::<u64>().unwrap_or(0) / 1024;
                return (total, avail);
            }
        }
    }
    (0, 0)
}

/// Real GPU detection via nvidia-smi. Never simulated: if the tool or a GPU is absent, there is no GPU.
pub fn gpu_summary() -> serde_json::Value {
    let out = std::process::Command::new("nvidia-smi")
        .args(["--query-gpu=name,uuid,memory.total,memory.used,utilization.gpu,temperature.gpu,driver_version", "--format=csv,noheader,nounits"])
        .output();
    match out {
        Ok(o) if o.status.success() => {
            let gpus: Vec<_> = String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(|l| {
                    let f: Vec<&str> = l.split(',').map(|s| s.trim()).collect();
                    json!({"name": f.first(), "uuid": f.get(1), "mem_total_mb": f.get(2), "mem_used_mb": f.get(3),
                           "util_pct": f.get(4), "temp_c": f.get(5), "driver": f.get(6)})
                })
                .collect();
            json!({"available": !gpus.is_empty(), "gpus": gpus})
        }
        _ => json!({"available": false, "gpus": []}),
    }
}
