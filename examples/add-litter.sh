# Add a litter of kittens
for name in Mochi Miso Maple; do
  pawplacer pets create \
    --set name="$name" \
    --set species=cat \
    --set sex=unknown \
    --set age_category=baby \
    --set status=intake
done
