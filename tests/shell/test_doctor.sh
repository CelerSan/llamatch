#!/usr/bin/env bash
# doctor.sh must exist, be executable and have a valid bash syntax.

set -eu

script=scripts/doctor.sh

[ -f "$script" ] || { echo "$script is missing"; exit 1; }
[ -x "$script" ] || { echo "$script is not executable"; exit 1; }
bash -n "$script"
