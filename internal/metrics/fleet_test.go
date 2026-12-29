package metrics

import "testing"

func TestFleetLinux(t *testing.T) {
	s := parseFleet("host", `#stat1
cpu 0 0 0 0 0 0 0 0
#stat2
cpu 75 0 5 19 1 0 0 0
#cores
4
#load
8.0 6.3 2.2 1/2 30
#mem
MemTotal: 100 kB
MemAvailable: 25 kB
#disk
/sda1 ext4 100 20 80 20% /
/sdb1 xfs 100 95 5 95% /data stores
tmpfs tmpfs 100 100 0 100% /sys
#end`, false)
	if s.ServerID != "host" || *s.CPU != 80 || *s.Memory != 75 || *s.Disk != 95 || s.Mount != "/data stores" || *s.Load != 8 || s.Total != 102400 || s.Cores != 4 {
		t.Fatalf("bad summary %+v", s)
	}
}

func TestFleetMacWindows(t *testing.T) {
	mac := parseFleet("m", `#darwin
#cores
8
#total
409600
#page
4096
#vm
Pages active: 20.
Pages wired down: 10.
Pages occupied by compressor: 30.
#cpu
0 0 100 2.0 1.0 0.9
#load
{ 2.0 1.0 0.9 }
#disk
/dev/disk1 100 80 20 80% /
#end`, false)
	if mac.CPU == nil || *mac.CPU != 0 || *mac.Memory != 60 || *mac.Disk != 80 || *mac.Load != 2 {
		t.Fatalf("unexpected Mac summary %+v", mac)
	}
	win := parseFleet("w", "#cores\r\n6\r\n#cpu\r\n9.5\r\n#total\r\n100\r\n#free\r\n25\r\n#disk\r\nC: 100 0\r\n#end\r\n", true)
	if *win.CPU != 9.5 || *win.Memory != 75 || *win.Disk != 100 || win.Mount != "C:" || win.Load != nil {
		t.Fatalf("unexpected Windows summary %+v", win)
	}
}

func TestFleetMissingIsNotIdle(t *testing.T) {
	for _, data := range []string{"#cpu\nNaN\n#total\n100\n#end", "#cpu\n14\n#total\n100\n#free\n0", "#mem\nMemTotal: 1 kB\n#load\nNaN\n#end"} {
		for _, win := range []bool{true, false} {
			s := parseFleet("x", data, win)
			if s.CPU != nil || s.Memory != nil || s.Disk != nil || s.Load != nil {
				t.Fatalf("claimed missing reading %+v", s)
			}
		}
	}
}

func TestFleetMetadataAndMalformedCounters(t *testing.T) {
	s := parseFleet("ssh", `#arch
x86_64
#product
Cloud PC
#distro
"Example Linux"
#model
4th Generation
#cores
0.5
#mem
MemTotal: 123 kB
MemAvailable: bad kB
#disk
/dev/x ext4 100 - 50 50% /
#end`, false)
	if s.Arch != "x86_64" || s.Product != "Cloud PC" || s.Distro != "Example Linux" || s.CPUModel != "4th Generation" {
		t.Fatalf("missing host summary: %#v", s)
	}
	if s.Cores != 0 || s.Memory != nil || s.Disk != nil {
		t.Fatalf("invalid counters treated as real: %#v", s)
	}
}
