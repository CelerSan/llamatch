#!/usr/bin/env bash
# choose_backup.sh prints the chosen file only after a valid number and « oui ».

set -eu

folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT

expect() { # expected output, typed answers
	local got
	got=$(printf '%b' "$2" | bash scripts/choose_backup.sh "$folder" data 2>/dev/null)
	if [ "$got" != "$1" ]; then
		echo "answers '$2': got '$got' instead of '$1'"
		exit 1
	fi
}

expect "" "1\noui\n" # no backup at all
touch "$folder/llamatch-a.tar.gz" "$folder/llamatch-b.tar.gz" "$folder/autre.txt"
expect "llamatch-b.tar.gz" "2\noui\n"
expect "" "2\nnon\n"
expect "" "\n"
expect "" "3\noui\n"
expect "" "0\noui\n"
expect "" "x\noui\n"
