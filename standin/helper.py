# Starts one program, on a real terminal or on real pipes, and hands on what it prints.
# in:  lines {"i": base64} or {"size":[cols,rows]};  out: lines {"pid":n} {"o":base64} {"e":code}
import sys, os, json, base64, select, signal, struct, fcntl, termios
spec = json.loads(sys.argv[1])
env, argv, cwd, size = spec['env'], spec['argv'], spec['cwd'], spec.get('size')
def setsize(fd, s): fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', s[1], s[0], 0, 0))
def say(o): os.write(1, (json.dumps(o) + '\n').encode())
def say_all(o):
    b = (json.dumps(o) + '\n').encode()
    while b: b = b[os.write(1, b):]
if size:
    master, slave = os.openpty()
    if not spec.get('nosize'): setsize(master, size)
    a = termios.tcgetattr(slave); a[6][termios.VSUSP] = b'\0'; termios.tcsetattr(slave, termios.TCSANOW, a)
    rd = wr = master
    os.set_inheritable(slave, True)
else:
    cin, wr = os.pipe(); rd, cout = os.pipe(); cerr = cout
    if spec.get('sep'): rd2, cerr = os.pipe()
pid = os.fork()
if pid == 0:
    try:
        os.setsid()
        if size:
            fcntl.ioctl(slave, termios.TIOCSCTTY, 0); fds = (slave, slave, slave)
        else: fds = (cin, cout, cerr)
        for i, f in enumerate(fds): os.dup2(f, i)
        os.closerange(3, 256)
        for s in range(1, 32):
            try: signal.signal(s, signal.SIG_DFL)
            except Exception: pass
        os.chdir(cwd); os.execve(argv[0], argv[1:], env)
    except BaseException as e:
        os.write(2, str(e).encode()); os._exit(126)
if size: os.close(slave)
else: os.close(cin); os.close(cout)
say({'pid': pid})
r, w = os.pipe(); os.set_blocking(w, False); signal.set_wakeup_fd(w); signal.signal(signal.SIGCHLD, lambda *a: None)
buf = b''; pend = b''; last = False; shut = False; ended = False; open_out = True
os.set_blocking(wr, False)
def out():
    global open_out
    try: d = os.read(rd, 65536)
    except BlockingIOError: return False
    except OSError: d = b''
    if not d: open_out = False; return False
    say_all({'o': base64.b64encode(d).decode()}); return True
while True:
    a, b, _ = select.select([0, r] + ([rd] if open_out else []), [wr] if pend else [], [])
    if rd in a: out()
    if b:
        try: pend = pend[os.write(wr, pend[:4096]):]
        except BlockingIOError: pass
        except OSError: pend = b''
    if 0 in a:
        d = os.read(0, 1 << 20)
        if not d: os._exit(0)
        buf += d
        while b'\n' in buf:
            l, buf = buf.split(b'\n', 1); m = json.loads(l)
            if 'end' in m: last = not size and not shut
            elif 'i' in m and not (shut or last): pend += base64.b64decode(m['i'])
            elif 'size' in m and size and not ended:
                try: setsize(master, m['size'])
                except OSError: pass
    if last and not pend: os.close(wr); last = False; shut = True
    if r in a or not ended:
        if r in a: os.read(r, 100)
        p, st = os.waitpid(pid, os.WNOHANG) if not ended else (0, 0)
        if p:
            ended = True
            while open_out and select.select([rd], [], [], 0.01)[0] and out(): pass
            if spec.get('sep'): os.close(cerr); say_all({'o': base64.b64encode(os.read(rd2, 65536)).decode()})
            say_all({'e': os.WEXITSTATUS(st) if os.WIFEXITED(st) else 128 + os.WTERMSIG(st)})
            if size: os._exit(0)
    if ended and not open_out: os._exit(0)
