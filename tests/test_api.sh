#!/bin/bash
BASE="http://localhost:3000"
echo "→ Test GET /api/products"
COUNT=$(curl -sf $BASE/api/products | python3 -c "import sys,json; d=json.load(sys.stdin); print(len(d.get('data',[])))")
[ "$COUNT" -ge 7 ] || { echo "GAGAL: kurang dari 7 produk"; exit 1; }
echo "✓ Products: $COUNT produk"
echo "→ Test POST /api/checkout"
RESP=$(curl -sf -X POST $BASE/api/checkout \
  -H "Content-Type: application/json" \
  -d '{"items":[{"productId":"gula","qty":1,"unit":"kg"}],"payment":50000}')
CHANGE=$(echo $RESP | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('data',{}).get('change',0))")
[ "$CHANGE" -eq 34000 ] || { echo "GAGAL: kembalian harusnya 34000, dapat $CHANGE"; exit 1; }
echo "✓ Checkout: kembalian Rp $CHANGE"
echo "→ Test GET /exports/products.csv"
HEADER=$(curl -sf $BASE/exports/products.csv | head -1)
[[ "$HEADER" == *"name"* ]] || { echo "GAGAL: header CSV salah"; exit 1; }
echo "✓ CSV export OK"
echo "Semua API test lulus"
