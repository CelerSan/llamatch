#!/usr/bin/env bash
# Asks which backup to restore, then for a confirmation. Prints the chosen file name on the
# standard output (nothing when cancelled); everything meant for the user goes to stderr.
# Usage: choose_backup.sh <backups folder> <data folder>

set -u

folder=$1
data=$2

shopt -s nullglob
files=()
for path in "$folder"/*.tar.gz; do
	files+=("${path##*/}")
done

if [ "${#files[@]}" -eq 0 ]; then
	echo "Aucune sauvegarde dans $folder/." >&2
	exit 0
fi

echo "Sauvegardes de $folder/ :" >&2
for i in "${!files[@]}"; do
	size=$(du -h "$folder/${files[$i]}" | cut -f1)
	echo "  $((i + 1))) ${files[$i]} ($size)" >&2
done

read -r -p "Numéro de la sauvegarde à restaurer (Entrée pour annuler) : " choice
if ! [[ "$choice" =~ ^[1-9][0-9]{0,5}$ ]] || [ "$choice" -gt "${#files[@]}" ]; then
	echo "Annulé." >&2
	exit 0
fi
file=${files[$((choice - 1))]}

echo "Le contenu de $data/ sera remplacé par $file (il est d'abord sauvegardé), et Llamatch arrêté." >&2
read -r -p "Tape « oui » pour confirmer : " answer
if [ "$answer" != "oui" ]; then
	echo "Annulé." >&2
	exit 0
fi

printf '%s\n' "$file"
