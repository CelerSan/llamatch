#!/usr/bin/env bash
# The Makefile must declare every expected target.

set -eu

required="doctor build dev down shell logs test test-back test-front lint fake-llm reset-data backup restore prod-backup prod-restore reset-password login certs e2e audit"

missing=0
for target in $required; do
	if ! grep -qE "^${target}:" Makefile; then
		echo "Makefile target '$target' is missing"
		missing=1
	fi
done

exit "$missing"
