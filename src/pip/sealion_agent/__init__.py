"""Starts the SEA-LION terminal agent with the Node.js that pip installed beside it."""

import importlib.util
import os
import shutil
import subprocess
import sys
from pathlib import Path


def find_node() -> str:
    spec = importlib.util.find_spec("nodejs_wheel")
    for folder in (spec.submodule_search_locations or []) if spec else []:
        for name in ("bin/node", "node.exe"):
            node = Path(folder, name)
            if node.is_file():
                return str(node)
    node = shutil.which("node")
    if node:
        return node
    sys.exit("Node.js was not found. Reinstall with: pip install --force-reinstall sealion-agent")


def main() -> None:
    command = [find_node(), str(Path(__file__).parent / "app" / "out" / "main" / "cli.js"), *sys.argv[1:]]
    if os.name != "nt":
        # Taking over this process lets Ctrl+C and other signals reach the agent directly.
        os.execv(command[0], command)
    process = subprocess.Popen(command)
    while True:
        try:
            sys.exit(process.wait())
        except KeyboardInterrupt:
            # The agent receives Ctrl+C too, and decides what it means.
            continue
