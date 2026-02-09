#!/usr/bin/env python3
"""
PTY bridge: allocates a real pseudo-terminal, runs bash inside it,
and bridges stdin/stdout pipes to the PTY master fd.
Supports resize via a special binary control sequence on stdin.
"""
import pty, os, sys, select, signal, struct, fcntl, termios

RESIZE_PREFIX = b'\x00RESIZE\x00'

def set_winsize(fd, rows, cols):
    s = struct.pack('HHHH', rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, s)

def main():
    rows = int(os.environ.get('LINES', '24'))
    cols = int(os.environ.get('COLUMNS', '80'))

    pid, master_fd = pty.fork()

    if pid == 0:
        os.execvp('bash', ['bash', '-i'])
        sys.exit(1)

    set_winsize(master_fd, rows, cols)

    stdin_fd = sys.stdin.fileno()
    stdout_fd = sys.stdout.fileno()

    try:
        os.set_inheritable(stdout_fd, True)
    except:
        pass

    try:
        while True:
            rlist, _, _ = select.select([stdin_fd, master_fd], [], [], 0.02)
            for fd in rlist:
                if fd == stdin_fd:
                    data = os.read(stdin_fd, 4096)
                    if not data:
                        return
                    if len(data) >= 12 and data[:8] == RESIZE_PREFIX:
                        r = int.from_bytes(data[8:10], 'big')
                        c = int.from_bytes(data[10:12], 'big')
                        if r > 0 and c > 0:
                            set_winsize(master_fd, r, c)
                            os.kill(pid, signal.SIGWINCH)
                        rest = data[12:]
                        if rest:
                            os.write(master_fd, rest)
                    else:
                        os.write(master_fd, data)
                elif fd == master_fd:
                    try:
                        data = os.read(master_fd, 4096)
                        if not data:
                            return
                        os.write(stdout_fd, data)
                    except OSError:
                        return
    except (KeyboardInterrupt, OSError):
        pass
    finally:
        # Kill the entire child process group (bash + java + all descendants).
        # pty.fork() calls setsid(), so the child's PGID equals its PID.
        try:
            os.killpg(pid, signal.SIGTERM)
        except:
            pass
        import time
        time.sleep(0.5)
        try:
            os.killpg(pid, signal.SIGKILL)
        except:
            pass
        try:
            os.waitpid(pid, os.WNOHANG)
        except:
            pass

if __name__ == '__main__':
    main()
