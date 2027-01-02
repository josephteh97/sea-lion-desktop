"""Uses the agent's model list in a real terminal, as a person would. Started by cli.mjs.

Linux needs only Python. Windows needs the pywinpty package, so the check is optional there.
"""
import re
import sys
import threading
import time

command, folder = sys.argv[1:3]

if sys.platform == "win32":
    from winpty import PtyProcess

    process = PtyProcess.spawn([command], cwd=folder, dimensions=(24, 80))
    read, write = lambda: process.read(4096), process.write
else:
    import fcntl
    import os
    import pty
    import struct
    import termios

    pid, terminal = pty.fork()
    if pid == 0:
        os.chdir(folder)
        os.environ["TERM"] = "xterm-256color"
        os.execv(command, [command])
    fcntl.ioctl(terminal, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
    read = lambda: os.read(terminal, 4096).decode("utf-8", "replace")
    write = lambda text: os.write(terminal, text.encode())

screen = ""


def collect():
    global screen
    try:
        while text := read():
            screen += text
    except (EOFError, OSError):
        pass  # The terminal closes when the agent leaves.


reader = threading.Thread(target=collect, daemon=True)
reader.start()
seen = 0


def after(text, keys=None):
    """Waits for text after what was already seen, then presses keys."""
    global seen
    end = time.time() + 30
    while True:
        # Colors and cursor movement come between the words.
        shown = re.sub(r"\x1b\[[0-9;?]*[ -/]*[@-~]", "", screen[seen:])
        if text in shown:
            break
        if time.time() > end:
            sys.exit(f"Did not see {text!r}. On screen: {shown[-1500:]!r}")
        time.sleep(0.02)
    if keys:
        time.sleep(0.2)
        seen = len(screen)
        write(keys)


UP, DOWN, ENTER, CTRL_C = "\x1b[A", "\x1b[B", "\r", "\x03"
after("> ", "/model" + ENTER)
after("Choose a model")
after("› first/Alpha", DOWN)
after("› second/Beta", DOWN)
after("› third/Gamma", UP)
after("› second/Beta", ENTER)
after("Model: second/Beta")
after("> ", "/model" + ENTER)
after("› second/Beta (current)", UP)
after("› first/Alpha", CTRL_C)
after("Model: second/Beta")
after("> ", "/model" + ENTER)
after("› second/Beta (current)", "\x1b")
after("Model: second/Beta")
after("> ", "/exit" + ENTER)
reader.join(15)
if reader.is_alive():
    sys.exit("The agent did not leave.")
print("Real terminal test passed.")
