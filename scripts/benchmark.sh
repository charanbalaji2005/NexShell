#!/usr/bin/env bash
# Quick on-host measurement: control-plane memory, host memory and API latency. Run on the VM.
set -euo pipefail
PID=$(systemctl show -p MainPID --value nexshell)
echo "nexshell RSS:      $(awk '/VmRSS/ {printf "%.1f MB", $2/1024}' /proc/$PID/status)"
echo "host MemAvailable: $(awk '/MemAvailable/ {printf "%d MB", $2/1024}' /proc/meminfo) of $(awk '/MemTotal/ {printf "%d MB", $2/1024}' /proc/meminfo)"
echo "containers:        $(docker ps -q --filter label=nexshell.instance | wc -l) running"
echo -n "healthz latency (100 requests): "
s=$(date +%s%N); for i in $(seq 100); do curl -fsS -o /dev/null http://127.0.0.1:8080/healthz; done; e=$(date +%s%N)
echo "$(( (e - s) / 100000000 )).$(( (e - s) / 10000000 % 10 )) ms avg"
docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}' $(docker ps -q --filter label=nexshell.instance) 2>/dev/null || true
