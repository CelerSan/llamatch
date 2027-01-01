#!/usr/bin/env bash
# The project skeleton must contain the expected files and folders.

set -eu

missing=0
for path in README.md Makefile compose.dev.yml .gitignore .env.example LICENSE \
	backend/llamatch backend/alembic backend/tests backend/alembic.ini \
	frontend/src frontend/tests fake_llm e2e scripts/doctor.sh; do
	if [ ! -e "$path" ]; then
		echo "missing: $path"
		missing=1
	fi
done

# The developer's private documents (PLAN.md, PROGRESS.md…) are not published: they are only
# checked when present, on the developer's machine.
if [ -e PROGRESS.md ]; then
	for path in CLAUDE.md PLAN.md docs/CAHIER_DES_CHARGES.md; do
		if [ ! -e "$path" ]; then
			echo "missing: $path"
			missing=1
		fi
	done
	# PROGRESS.md must list the 71 steps.
	rows=$(grep -cE '^\| [0-9]+ ' PROGRESS.md || true)
	if [ "$rows" -ne 71 ]; then
		echo "PROGRESS.md lists $rows steps instead of 71"
		missing=1
	fi
fi

# They must never be published by mistake: .gitignore leaves out docs/ and every Markdown
# file except the READMEs and the changelog.
for rule in 'docs/*' '*.md' '!README.md'; do
	if ! grep -qxF -- "$rule" .gitignore; then
		echo ".gitignore lacks the rule: $rule"
		missing=1
	fi
done
allowed='!CHANGELOG.md
!README.*.md
!README.md
!backend/llamatch/artifact_guides/*.md
!backend/tests/fixtures/*.md'
public=$(grep -E '^!(docs/|.*\.md$)' .gitignore | LC_ALL=C sort)
if [ "$public" != "$allowed" ]; then
	echo ".gitignore publishes other documents than expected: $public"
	missing=1
fi
if [ ! -e CHANGELOG.md ]; then
	echo "missing: CHANGELOG.md"
	missing=1
fi

exit "$missing"
