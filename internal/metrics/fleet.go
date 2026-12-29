package metrics

import (
	"math"
	"strconv"
	"strings"
)

// FleetSample is intentionally small. A missing counter is different from
// an idle machine. Do not forward commands, processes, users or SSH errors.
type FleetSample struct {
	ServerID string   `json:"serverId"`
	CPU      *float64 `json:"cpu"`
	Memory   *float64 `json:"memory"`
	Disk     *float64 `json:"disk"`
	Mount    string   `json:"mount"`
	Load     *float64 `json:"load"`
	Cores    int      `json:"cores"`
	Total    uint64   `json:"total"`
	Distro   string   `json:"distro,omitempty"`
	Arch     string   `json:"arch,omitempty"`
	CPUModel string   `json:"cpuModel,omitempty"`
	Product  string   `json:"product,omitempty"`
}

// A single round trip, including macOS detection. In particular, don't list
// processes, run nvidia-smi or block on remote mounts for a fleet overview.
const fleetScript = commandPath + `
export LC_ALL=C
echo '#arch'; uname -m 2>/dev/null
if [ "$(uname -s)" = Darwin ]; then
  echo '#darwin'
  echo '#distro'; echo "macOS $(sw_vers -productVersion 2>/dev/null)"
  echo '#product'; sysctl -n hw.model 2>/dev/null
  echo '#model'; sysctl -n machdep.cpu.brand_string 2>/dev/null
  echo '#cores'; sysctl -n hw.ncpu
  echo '#total'; sysctl -n hw.memsize
  echo '#page'; sysctl -n hw.pagesize
  echo '#vm'; vm_stat
  echo '#cpu'; iostat -c 2
  echo '#load'; sysctl -n vm.loadavg
  echo '#disk'; df -k -P -l -i 2>/dev/null | tail -n +2
  echo '#mount'; mount
else
  echo '#stat1'; head -n 1 /proc/stat
  echo '#distro'; sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null
  echo '#product'; head -n 1 /sys/class/dmi/id/product_name 2>/dev/null
  echo '#model'; awk -F': ' '/^(model name|Hardware)[[:space:]]*:/ {print $2;exit}' /proc/cpuinfo 2>/dev/null
  sleep 0.25
  echo '#stat2'; head -n 1 /proc/stat
  echo '#cores'; nproc
  echo '#load'; cat /proc/loadavg
  echo '#mem'; grep -E '^(MemTotal|MemFree|MemAvailable|Buffers|Cached):' /proc/meminfo
  echo '#disk'; df -l -P -k -T 2>/dev/null | tail -n +2
fi
echo '#end'
`

const fleetWindows = `$ErrorActionPreference='SilentlyContinue'; ` +
	`$os = Get-CimInstance Win32_OperatingSystem; ` +
	`'#cores'; [Environment]::ProcessorCount; ` +
	`'#arch'; $env:PROCESSOR_ARCHITECTURE; '#distro'; $os.Caption; ` +
	`'#product'; (Get-CimInstance Win32_ComputerSystem).Model; '#model'; $chips = Get-CimInstance Win32_Processor; ($chips | Select-Object -First 1).Name; ` +
	`'#cpu'; $cpu = ($chips | Measure-Object -Property LoadPercentage -Average).Average; if($null -ne $cpu){$cpu.ToString([Globalization.CultureInfo]::InvariantCulture)}; ` +
	`'#total'; $os.TotalVisibleMemorySize; '#free'; $os.FreePhysicalMemory; '#disk'; ` +
	`Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { $_.DeviceID + ' ' + $_.Size + ' ' + $_.FreeSpace }; '#end'`

func CollectFleet(run Runner, id string, windows bool) FleetSample {
	cmd := fleetScript
	if windows {
		cmd = fleetWindows
	}
	res, err := run.Exec(id, cmd)
	if err != nil || res.Code != 0 {
		return FleetSample{ServerID: id}
	}
	return parseFleet(id, res.Stdout, windows)
}

func parseFleet(id, raw string, windows bool) FleetSample {
	s := FleetSample{ServerID: id}
	sec := split(raw)
	if _, ok := sec["end"]; !ok {
		return s
	}
	label := func(key string) string {
		v := strings.Trim(strings.TrimSpace(first(sec[key])), `"'`)
		if len(v) > 256 || strings.ContainsAny(v, "\x00\r\n") {
			return ""
		}
		return v
	}
	s.Distro, s.Arch = label("distro"), label("arch")
	s.CPUModel, s.Product = label("model"), label("product")
	if n, err := strconv.ParseUint(first(sec["cores"]), 10, 31); err == nil {
		s.Cores = int(n)
	}
	setMem := func(total, free uint64) {
		if total > 0 && free <= total {
			s.Total = total
			s.Memory = new(float64)
			*s.Memory = 100 * float64(total-free) / float64(total)
		}
	}
	setDisk := func(name string, pct float64) {
		if len(name) <= 512 && (s.Disk == nil || pct > *s.Disk) {
			s.Mount = name
			s.Disk = &pct
		}
	}
	_, darwin := sec["darwin"]
	switch {
	case windows:
		if cpu, err := strconv.ParseFloat(first(sec["cpu"]), 64); err == nil && cpu >= 0 && cpu <= 100 {
			s.CPU = &cpu
		}
		total, totalErr := strconv.ParseUint(first(sec["total"]), 10, 54)
		free, freeErr := strconv.ParseUint(first(sec["free"]), 10, 54)
		if totalErr == nil && freeErr == nil {
			setMem(total*1024, free*1024)
		}
		for _, line := range sec["disk"] {
			f := fields(line)
			if len(f) != 3 {
				continue
			}
			total := atou(f[1])
			if free, err := strconv.ParseUint(f[2], 10, 64); err == nil && total > 0 && total >= free {
				setDisk(f[0], 100*float64(total-free)/float64(total))
			}
		}
	case darwin:
		if tail := trailingNumbers(lastNonEmpty(sec["cpu"]), 6); tail != nil && tail[2] >= 0 && tail[2] <= 100 {
			busy := 100 - tail[2]
			s.CPU = &busy
		}
		if load := numbersIn(first(sec["load"])); len(load) >= 3 {
			s.Load = &load[0]
		}
		pages, size := vmStat(sec["vm"])
		if size == 0 {
			size = atou(first(sec["page"]))
		}
		total := atou(first(sec["total"]))
		if _, ok := pages["active"]; ok && size > 0 {
			used := (pages["active"] + pages["wired down"] + pages["occupied by compressor"]) * size
			setMem(total, total-min(used, total))
		}
		for _, d := range darwinDisks(validDiskRows(sec["disk"], 1), mountTypes(sec["mount"])) {
			setDisk(d.Mount, d.UsePercent)
		}
	default:
		a, aok := cpuLines(sec["stat1"])["cpu"]
		b, bok := cpuLines(sec["stat2"])["cpu"]
		if delta := b.sub(a); aok && bok && delta.total > 0 && delta.idleAll <= delta.total {
			busy := 100 * float64(delta.total-delta.idleAll) / float64(delta.total)
			s.CPU = &busy
		}
		if f := fields(first(sec["load"])); len(f) > 0 {
			if load, err := strconv.ParseFloat(f[0], 64); err == nil && load >= 0 && !math.IsInf(load, 0) {
				s.Load = &load
			}
		}
		// An invalid MemAvailable token must not become zero free bytes.
		mem := map[string]uint64{}
		for _, line := range sec["mem"] {
			f := fields(line)
			if len(f) != 3 || f[2] != "kB" {
				continue
			}
			if n, err := strconv.ParseUint(f[1], 10, 52); err == nil {
				mem[strings.TrimSuffix(f[0], ":")] = n * 1024
			}
		}
		if free, ok := mem["MemAvailable"]; ok {
			setMem(mem["MemTotal"], free)
		} else if free, ok := mem["MemFree"]; ok {
			setMem(mem["MemTotal"], free+mem["Buffers"]+mem["Cached"])
		}
		for _, d := range disks(validDiskRows(sec["disk"], 2), nil) {
			setDisk(d.Mount, d.UsePercent)
		}
	}
	return s
}

// df can return a placeholder instead of a counter. An unreadable used
// column isn't an idle disk and must not outrank a missing reading.
func validDiskRows(lines []string, offset int) []string {
	valid := lines[:0]
	for _, line := range lines {
		f := fields(line)
		if len(f) < offset+2 {
			continue
		}
		total, tErr := strconv.ParseUint(f[offset], 10, 54)
		used, uErr := strconv.ParseUint(f[offset+1], 10, 54)
		if tErr == nil && uErr == nil && total > 0 && used <= total {
			valid = append(valid, line)
		}
	}
	return valid
}
