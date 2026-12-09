package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

var kernel = syscall.NewLazyDLL("kernel32.dll")
var crypt = syscall.NewLazyDLL("crypt32.dll")

type blob struct {
	Size uint32
	Data *byte
}

func dpapi(src []byte, decrypt bool) ([]byte, error) {
	if len(src) == 0 || len(src) > 16<<20 {
		return nil, errors.New("vault-size")
	}
	in := blob{uint32(len(src)), &src[0]}
	var out blob
	fn := "CryptProtectData"
	if decrypt {
		fn = "CryptUnprotectData"
	}
	ok, _, _ := crypt.NewProc(fn).Call(uintptr(unsafe.Pointer(&in)), 0, 0, 0, 0, 1, uintptr(unsafe.Pointer(&out)))
	runtime.KeepAlive(src)
	if ok == 0 {
		return nil, errors.New("dpapi")
	}
	defer kernel.NewProc("LocalFree").Call(uintptr(unsafe.Pointer(out.Data)))
	return append([]byte(nil), unsafe.Slice(out.Data, int(out.Size))...), nil
}

func token() string {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("random unavailable")
	}
	return hex.EncodeToString(b[:])
}

type Settings struct {
	AutoStart, AutoCore bool
	Core                string
	GeoDir              string
	Port                int
	DNSPort             int
	UDP                 bool
	Region              string
	Rules               string
	RefreshHours        int
}
type Server struct {
	Name     string
	Key      string
	Host     string
	Port     int
	Cipher   string
	Password string
	Updated  int64
}
type Config struct {
	Settings Settings
	Nodes    []Server
	Selected string
}

func (c Config) clone() Config { c.Nodes = append([]Server(nil), c.Nodes...); return c }
func (c Config) find(name string) int {
	for i, v := range c.Nodes {
		if strings.EqualFold(v.Name, name) {
			return i
		}
	}
	return -1
}
func defaults() Config {
	exe, _ := os.Executable()
	base := filepath.Join(filepath.Dir(exe), "bin")
	for _, parent := range []string{filepath.Dir(exe), filepath.Dir(filepath.Dir(exe)), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")} {
		if parent == "" {
			continue
		}
		if _, e := os.Stat(filepath.Join(base, "mihomo", "mihomo.exe")); e == nil {
			break
		}
		p := filepath.Join(parent, "v2rayN", "bin")
		if _, e := os.Stat(filepath.Join(p, "mihomo", "mihomo.exe")); e == nil {
			base = p
			break
		}
	}
	return Config{Settings: Settings{
		Core: filepath.Join(base, "mihomo", "mihomo.exe"), GeoDir: base,
		Port: 44554, DNSPort: 1053, RefreshHours: 24,
	}}
}

func atomicFile(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".new-*")
	if err != nil {
		return err
	}
	name := f.Name()
	defer os.Remove(name)
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return os.Rename(name, path)
}

func loadConfig(path string) (Config, error) {
	var c Config
	enc, err := os.ReadFile(path)
	if err != nil {
		return c, err
	}
	data, err := dpapi(enc, true)
	if err != nil {
		return c, err
	}
	err = json.Unmarshal(data, &c)
	return c, err
}
func persist(dir string, c Config, backup bool) error {
	raw, err := json.Marshal(c)
	if err != nil {
		return err
	}
	enc, err := dpapi(raw, false)
	if err != nil {
		return err
	}
	path := filepath.Join(dir, "settings.bin")
	if backup {
		old, e := os.ReadFile(path)
		if e == nil {
			if err = atomicFile(filepath.Join(dir, "previous.bin"), old); err != nil {
				return err
			}
		} else if !os.IsNotExist(e) {
			return e
		}
	}
	return atomicFile(path, enc)
}

// Only explicitly attached children belong to the job. ShellExecute may
// create a browser process, which must outlive the tray application.
var proxyJob uintptr

func guardChildren() error {
	job, _, _ := kernel.NewProc("CreateJobObjectW").Call(0, 0)
	if job == 0 {
		return errors.New("job")
	}
	var info [144]byte // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, Windows amd64
	*(*uint32)(unsafe.Pointer(&info[16])) = 0x2000
	ok, _, _ := kernel.NewProc("SetInformationJobObject").Call(job, 9, uintptr(unsafe.Pointer(&info[0])), uintptr(len(info)))
	if ok == 0 {
		syscall.CloseHandle(syscall.Handle(job))
		return errors.New("job")
	}
	proxyJob = job // Non-inheritable. Windows closes it on manager exit.
	return nil
}

// os/exec closes the primary thread handle. Find that thread while the
// child is still suspended, so it cannot spawn helpers outside the job.
func attachAndResume(pid uint32) error {
	const processRights = 0x0100 | 0x0001 // SET_QUOTA | TERMINATE
	process, err := syscall.OpenProcess(processRights, false, pid)
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(process)
	if ok, _, _ := kernel.NewProc("AssignProcessToJobObject").Call(proxyJob, uintptr(process)); ok == 0 {
		return errCore
	}
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPTHREAD, 0)
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(snap)
	var entry struct {
		Size, Usage, ID, Owner, BasePriority, DeltaPriority, Flags uint32
	}
	next := kernel.NewProc("Thread32First")
	for {
		entry.Size = uint32(unsafe.Sizeof(entry))
		ok, _, _ := next.Call(uintptr(snap), uintptr(unsafe.Pointer(&entry)))
		if ok == 0 {
			return errCore
		}
		if entry.Size >= 16 && entry.Owner == pid {
			thread, _, _ := kernel.NewProc("OpenThread").Call(0x0002, 0, uintptr(entry.ID))
			if thread == 0 {
				return errCore
			}
			defer syscall.CloseHandle(syscall.Handle(thread))
			count, _, _ := kernel.NewProc("ResumeThread").Call(thread)
			if uint32(count) != 1 {
				return errCore
			}
			return nil
		}
		next = kernel.NewProc("Thread32Next")
	}
}
