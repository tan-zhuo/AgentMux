package profilelock

import "testing"

func TestOneOwnerPerProfile(t *testing.T) {
	dir := t.TempDir()
	a, err := Acquire(dir)
	if err != nil {
		t.Fatal(err)
	}
	if b, err := Acquire(dir); err == nil {
		b.Close()
		t.Fatal("acquired same profile twice")
	}
	b, err := Acquire(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	again, err := Acquire(dir)
	if err != nil {
		t.Fatal(err)
	}
	again.Close()
}
