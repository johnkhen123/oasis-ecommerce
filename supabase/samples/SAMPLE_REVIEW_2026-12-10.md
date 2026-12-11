# Sample historical data — final review (read-only)

**Date:** 10 December 2026
**Files reviewed:** `sample_historical_orders_2024_2026.sql` (430 lines), `orders.csv`,
`order_items.csv`, `inventory_movements.csv`
**Method:** read every line by eye; parsed the SQL text with an independent parser and compared it
field by field with the CSVs; replayed the file on a throwaway PostgreSQL copy that holds the
live product catalogue, the 5 real orders, 6 real lines and the 5 real movements.

**Nothing was executed against production, imported, committed or deployed.**

| # | Check | Verdict |
| --- | --- | --- |
| 1 | Complete SQL and all three CSV files inspected | **PASS** |
| 2 | Every CSV record matches its SQL insert | **PASS** |
| 3 | Ids, products, sizes, quantities, prices, totals, dates | **PASS** |
| 4 | The 5 existing movements are in the opening stock | **PASS** |
| 5 | Opening balance explained for each affected product | **PASS** |
| 6 | Cancelled orders have return rows; net effect zero | **PASS** |
| 7 | Rollback removes only sample rows | **PASS** |
| 8 | Sequences after run and rollback | **PASS** |
| 9 | No change to stock, size_stocks, price or status | **PASS** |
| 10 | Remaining issues for the live system | **NEEDS REVIEW** |

---

## 1. Files inspected — PASS

* SQL: 15 order inserts, 38 line inserts, 70 movement inserts, and no other statement except
  `begin` and `rollback`.
* No `update`, `delete`, `alter`, `drop`, `grant`, `revoke`, `truncate` or `create`.
* No insert into `products`, `profiles`, `users`, `order_item`, `auth.users` or any policy table.
* CSVs: 15 / 38 / 70 data rows plus a header. All four files carry the same 15 `HIST-` numbers.

## 2. CSV against SQL — PASS

Parsed the SQL values (handling quotes and the nested `select id from organizations` expression)
and compared every field:

| Comparison | Rows | Mismatches |
| --- | --- | --- |
| `orders.csv` vs order inserts | 15 | 0 |
| `order_items.csv` vs line inserts | 38 | 0 |
| `inventory_movements.csv` vs movement inserts | 70 | 0 |

Checked fields: order number, date, status, payment, name, email, phone, address, total,
`received_at`, product, line number, size, colour, quantity, unit price, line total, delta,
reason, note, and the simulated marker.

## 3. Field validation — PASS

* **Order ids:** the file does not set ids. The database assigns them; with today's maximum of
  14 they become 15–29. That is deliberate: `order_items` finds its parent by `order_number`, not
  by id, so a gap in ids cannot break the links.
* **Product ids:** all 38 lines point at live ids (1–5, 8–26). Ids 6 and 7 do not exist and are
  not used.
* **Sizes:** 38/38 exist in the product's size list, and each requested quantity fits the current
  per-size stock.
* **Prices:** 38/38 equal the live `products.price`. Historical price variation was not invented.
* **Quantities:** all positive integers (1–2).
* **Totals:** 15/15 equal `Σ quantity × unit_price`; total revenue 26,067.65.
* **Dates:** each order sits in its `HIST-` year (2024: 5, 2025: 5, 2026: 5, latest 5 Dec 2026).
  Lines are 1 minute after the order, sales 5 minutes after. Returns are one day later.
  `received_at` is set on the 11 Completed orders only, 6 days after the order.

## 4. The 5 existing movements — PASS

The live ledger holds 5 real sale rows: product 24 ×2 (orders #11 and #14), product 26 ×1
(#12), product 1 ×1 (#13), product 17 ×1 (#14). Their net effect is included in each opening
balance: 1 → −1, 17 → −1, 24 → −2, 26 → −1, every other product → 0.

Without that step the combined ledger would be 5 units above stock. It is not.

## 5. Opening balance per product — PASS

Formula: `initial = stock − (sample sales − sample returns + sample restocks) − real ledger net`.
"Sample net" below is sales − returns + restocks, with no initial row.

| Product | Stock | Real net | Sample net | Initial | Combined |
| --- | --- | --- | --- | --- | --- |
| 1 Oversized Streetwear Hoodie | 100 | −1 | −16 | 85 | 100 |
| 2 Slim Fit Denim Jacket | 105 | 0 | −2 | 107 | 105 |
| 3 Basic Crew Neck Cotton Tee | 112 | 0 | −3 | 115 | 112 |
| 4 Cargo Utility Pants | 95 | 0 | −2 | 97 | 95 |
| 5 Pleated Tennis Skirt | 66 | 0 | −1 | 67 | 66 |
| 8 V-neck Sweater | 92 | 0 | −1 | 93 | 92 |
| 9 V-Neck Petal Sleeve Dress | 25 | 0 | +10 | 15 | 25 |
| 10 Mini plain dress | 53 | 0 | −1 | 54 | 53 |
| 11 Wedding Guest dress | 57 | 0 | −1 | 58 | 57 |
| 12 Ribbed Knit Crop Top | 77 | 0 | −3 | 80 | 77 |
| 13 High-Waisted Wide Leg Trousers | 79 | 0 | −1 | 80 | 79 |
| 14 Oversized Graphic Streetwear Tee | 74 | 0 | −3 | 77 | 74 |
| 15 Casual Utility Cargo Pants | 69 | 0 | −1 | 70 | 69 |
| 16 Cotton Printed Graphic T-Shirt | 49 | 0 | +27 | 22 | 49 |
| 17 Elastic Drawstring Denim Shorts | 38 | −1 | −1 | 40 | 38 |
| 19 Wrap-Front V-Neck Maxi Dress | 63 | 0 | −1 | 64 | 63 |
| 20 High-Rise Stretch Cargo Pants | 66 | 0 | −1 | 67 | 66 |
| 21 Relaxed Fit Button-Down Shirt | 65 | 0 | −2 | 67 | 65 |
| 22 Short Sleeve Knit Polo | 82 | 0 | −1 | 83 | 82 |
| 23 Zip-Front Windbreaker Jacket | 80 | 0 | +18 | 62 | 80 |
| 24 Cropped Corduroy Jacket | 87 | −2 | +24 | 65 | 87 |
| 25 Tropical Print Resort Cover-Up Shirt | 85 | 0 | −1 | 86 | 85 |
| 26 Drawstring Board Shorts | 78 | −1 | −1 | 80 | 78 |

Products 16 and 23 have a net gain because their restock (30 and 20 units) is larger than their
sample sales. Products 9 and 24 also have restocks. All 23 products reconcile exactly.

## 6. Cancelled orders — PASS

| Order | Lines | Sale rows | Return rows | Net |
| --- | --- | --- | --- | --- |
| HIST-2024-00004 | 2 (p10 M, p13 S) | −1 each | +1 each, next day | 0 |
| HIST-2025-00004 | 2 (p24 M, p5 M) | −1 each | +1 each, next day | 0 |

Each cancelled line has exactly one sale and one return row, same product and size, and the pair
sums to zero. The order keeps its `total_amount`, which is correct: it is the value at checkout.
Reports excludes it from revenue.

## 7. Rollback — PASS

* The file ends with `rollback;`. Run as written on the rehearsal copy, it left the 5 real orders
  and 5 real movements untouched and added nothing.
* Run with `commit;`, then the delete rollback from the plan
  (`delete from inventory_movements where note like 'HIST seed%'` and
  `delete from orders where order_number like 'HIST-%'`), the result was exactly 5 real orders,
  6 real lines and 5 real movements again.
* The two predicates match nothing live today: no production order starts with `HIST-`
  (they are `ORD-00010` … `ORD-00014`), and no production movement note starts with `HIST seed`
  (they are `Order #11` … `Order #14`).
* Deleting sample orders cascades only their own lines, because `order_items.order_id` is
  `on delete cascade`. No product, profile or real order is touched.

## 8. Sequences — PASS

Measured on the rehearsal copy (starting values 14 / 6 / 5):

| Step | orders | order_items | inventory_movements |
| --- | --- | --- | --- |
| Before | 14 | 6 | 5 |
| After one run, even with `rollback` | 29 | 44 | 75 |
| After a second run | 44 | 82 | 145 |

`nextval()` is not transactional. A rollback does **not** return the ids. So:

* the next real checkout gets order id 30 and order number `ORD-00030`, so `ORD-00015`–`ORD-00029`
  never exist;
* the same applies to line and movement ids.

This is harmless for the app: nothing assumes continuous ids, and `place_order()` builds the
order number from the id it receives. Expect visible gaps in ids after any sample run.

## 9. Products untouched — PASS

* The file contains no `update` at all, so `stock`, `size_stocks`, `price` and `status` cannot
  change.
* Rehearsal proof: a full snapshot of those four columns before and after the insert was
  identical for all 24 products.
* The ledger explains stock instead of changing it. Stock, low-stock warnings and the storefront
  are unaffected.

## 10. Remaining issues — NEEDS REVIEW

| Issue | Effect | Recommendation |
| --- | --- | --- |
| The anon key still reads `orders`, `order_items` and `inventory_movements` | The 15 fake customers, phones and addresses become public | Apply the proposed read revoke before seeding |
| A Cancelled order can be set back to Completed | Live `set_order_status()` allows it, and `cancel_order()` is not applied. Revenue would then count an order whose stock was already returned | Do not change sample statuses in Sales until `20261207000100` is applied |
| Sample orders appear first in Sales | Sorting is by id descending, so the 15 `HIST-` rows push the 5 real orders to page 2 | Accept, or filter by status/date when demoing |
| Reports has no year filter | 2024–2026 is visible only under "All-time"; the trend shows the last 7 selling days | Add a year filter, or demo "All-time" |
| `orders.updated_at` is the insert date | The row says created 2024, updated 10 Dec 2026 | Harmless; worth one line in the project report |
| Order ids are unknown before insert | Tracking needs the numeric id plus the email | After import, list them with `select id, order_number from orders where order_number like 'HIST-%'` |
| `notes` is invisible in the UI | The visible marker is `HIST-` only | Keep the order-number prefix |
| No customer link | `customer_id` is NULL, so no account sees this history and no review is possible | Correct for a guest sample; test accounts are a separate decision |
| Per-size history cannot reconcile | `size_stocks` is today's snapshot; the ledger records the size but no per-size history exists | Do not claim per-size accuracy |
| Sample and full seed are not additive | Both write opening rows; running both doubles the baseline | Roll back the sample before the full seed, or reuse its numbers |
| Product 18 is not used | Its stock (37) has no ledger rows, so it does not reconcile | The full seed should cover it |
| Sequence gaps | Ids 15–29, line ids 7–44, movement ids 6–75 will not exist | Expected; no action needed |

---

## Verdict

The 15-order sample is correct and safe to review. Checks 1–9 pass on the evidence above. Check 10
lists items that need a decision, not data changes. Nothing was applied, imported, committed or
deployed.
