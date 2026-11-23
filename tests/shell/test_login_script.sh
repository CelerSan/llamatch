#!/usr/bin/env bash
# login.sh must exist, be executable and have a valid bash syntax.

set -eu

script=scripts/login.sh
[ -x "$script" ] || { echo "$script is missing or not executable"; exit 1; }
bash -n "$script"
