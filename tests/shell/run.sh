#!/usr/bin/env bash
# Runs every tests/shell/test_*.sh file and reports the result.
# Executed inside the `shell-tests` container (see compose.dev.yml).

set -u

cd "$(dirname "$0")/../.." || exit 1

failed=0
total=0
for test_file in tests/shell/test_*.sh; do
	total=$((total + 1))
	if bash "$test_file"; then
		echo "PASSED  $test_file"
	else
		echo "FAILED  $test_file"
		failed=$((failed + 1))
	fi
done

echo "$((total - failed))/$total tests shell réussis."
[ "$failed" -eq 0 ]
