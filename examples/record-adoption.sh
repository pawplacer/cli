# Mark a pet as adopted and add the adopter
pawplacer pets update DOG-42 \
  --set status=adopted \
  --set adopter.name="Kai Lee" \
  --set adopter.email=kai@example.org
