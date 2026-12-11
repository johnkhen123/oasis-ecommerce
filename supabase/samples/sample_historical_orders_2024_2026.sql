-- ============================================================================
-- Oasis Clothing — SAMPLE historical data, 15 orders (5 per year), FOR REVIEW
-- ============================================================================
-- REVIEW SAMPLE ONLY. Do not run on production until the plan is approved.
--
-- Insert order:
--   1. public.orders          15 rows, order_number HIST-YYYY-NNNNN
--   2. public.order_items     38 rows, one per order line
--   3. public.inventory_movements  70 rows: 23 initial + 5 restock
--                                 + 38 sale + 4 return
--
-- What this sample does NOT do:
--   * no UPDATE and no DELETE anywhere
--   * public.products.stock, size_stocks, price and status are not touched
--   * no auth.users, no public.profiles, no public.users, no public.order_item
--   * no policy, grant, function, trigger or bucket is changed
--
-- Simulated records are marked three ways:
--   * order_number starts with HIST-
--   * inventory_movements.note starts with HIST seed
--   * every customer email is @example.test
--
-- The file ends with ROLLBACK so an accidental run keeps nothing.
-- Change the last line to COMMIT only after the review is approved.
--
-- Checks this data satisfies (verified on a throwaway copy, see the report):
--   * each order total = sum(quantity * unit_price) of its lines
--   * orders.items matches order_items line by line (same id, name, price,
--     quantity, size and color)
--   * every product_id is a live catalogue id (1–26; 6 and 7 do not exist)
--   * every size exists for that product
--   * per product: initial + restock - sale + return = current stock, and
--     the opening balance already subtracts the real ledger rows that exist
--     today (5 sales), so the COMBINED ledger still equals stock
--   * cancelled orders keep their sale rows and get one return row per line
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Orders. customer_id stays NULL: these are guest orders, and no Auth user
--    or profile is created. received_at is set only for Completed orders.
-- ---------------------------------------------------------------------------
insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Alonzo', 'test.buyer.01@example.test', '+63 900 000 0001', '101 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'COD', 'Completed', 2100.00, '[{"id":1,"name":"Oversized Streetwear Hoodie","price":850,"quantity":1,"size":"M","selectedSize":"M","color":"Black","category":"Outerwear, Men"},{"id":3,"name":"Basic Crew Neck Cotton Tee","price":350,"quantity":2,"size":"L","selectedSize":"L","color":"White","category":"Tops, Men, Women"},{"id":5,"name":"Pleated Tennis Skirt","price":550,"quantity":1,"size":"S","selectedSize":"S","color":"White","category":"Bottoms, Women"}]'::jsonb, 'HIST-2024-00001',
        'SIMULATED-HISTORICAL SAMPLE 2024', '2024-01-18 10:24:00+08', '2024-01-24 10:24:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Basco', 'test.buyer.02@example.test', '+63 900 000 0002', '102 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'GCash', 'Completed', 879.35, '[{"id":9,"name":"V-Neck Petal Sleeve Dress","price":580.35,"quantity":1,"size":"S","selectedSize":"S","color":"Light Green","category":"Women, Dresses"},{"id":12,"name":"Ribbed Knit Crop Top","price":299,"quantity":1,"size":"M","selectedSize":"M","color":"White","category":"Women, Tops"}]'::jsonb, 'HIST-2024-00002',
        'SIMULATED-HISTORICAL SAMPLE 2024', '2024-03-09 15:41:00+08', '2024-03-15 15:41:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Cruz', 'test.buyer.03@example.test', '+63 900 000 0003', '103 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'COD', 'Completed', 2640.00, '[{"id":2,"name":"Slim Fit Denim Jacket","price":1250,"quantity":1,"size":"M","selectedSize":"M","color":"Blue","category":"Outerwear, Men, Women"},{"id":4,"name":"Cargo Utility Pants","price":950,"quantity":1,"size":"L","selectedSize":"L","color":"olive green","category":"Bottoms, Men"},{"id":16,"name":"Cotton Printed Graphic T-Shirt","price":220,"quantity":2,"size":"M","selectedSize":"M","color":"Black","category":"Tops, Kids"}]'::jsonb, 'HIST-2024-00003',
        'SIMULATED-HISTORICAL SAMPLE 2024', '2024-06-22 09:07:00+08', '2024-06-28 09:07:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Dizon', 'test.buyer.04@example.test', '+63 900 000 0004', '104 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'GCash', 'Cancelled', 1224.25, '[{"id":10,"name":"Mini plain dress","price":574.25,"quantity":1,"size":"M","selectedSize":"M","color":"Green","category":"Women, Dresses"},{"id":13,"name":"High-Waisted Wide Leg Trousers","price":650,"quantity":1,"size":"S","selectedSize":"S","color":"Black","category":"Women, Bottoms"}]'::jsonb, 'HIST-2024-00004',
        'SIMULATED-HISTORICAL SAMPLE 2024', '2024-09-14 18:33:00+08', null);

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Estrella', 'test.buyer.05@example.test', '+63 900 000 0005', '105 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'COD', 'Completed', 2135.45, '[{"id":8,"name":"V-neck Sweater","price":430,"quantity":1,"size":"L","selectedSize":"L","color":"Blue","category":"Tops, Men, Outerwear"},{"id":11,"name":"Wedding Guest dress","price":475.45,"quantity":1,"size":"M","selectedSize":"M","color":"Maroon","category":"Women, Dresses"},{"id":23,"name":"Zip-Front Windbreaker Jacket","price":850,"quantity":1,"size":"M","selectedSize":"M","color":"Black","category":"Women, Men, Outerwear"},{"id":26,"name":"Drawstring Board Shorts","price":380,"quantity":1,"size":"L","selectedSize":"L","color":"Green","category":"Men, Beachwear"}]'::jsonb, 'HIST-2024-00005',
        'SIMULATED-HISTORICAL SAMPLE 2024', '2024-11-29 11:12:00+08', '2024-12-05 11:12:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Flores', 'test.buyer.06@example.test', '+63 900 000 0006', '106 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'COD', 'Completed', 1688.00, '[{"id":14,"name":"Oversized Graphic Streetwear Tee","price":399,"quantity":2,"size":"M","selectedSize":"M","color":"Gray","category":"Men, Tops"},{"id":15,"name":"Casual Utility Cargo Pants","price":890,"quantity":1,"size":"L","selectedSize":"L","color":"Brown","category":"Men, Bottoms"}]'::jsonb, 'HIST-2025-00001',
        'SIMULATED-HISTORICAL SAMPLE 2025', '2025-02-07 13:58:00+08', '2025-02-13 13:58:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Garcia', 'test.buyer.07@example.test', '+63 900 000 0007', '107 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'GCash', 'Completed', 2290.00, '[{"id":19,"name":"Wrap-Front V-Neck Maxi Dress","price":890,"quantity":1,"size":"M","selectedSize":"M","color":"Black","category":"Curve, Dresses"},{"id":20,"name":"High-Rise Stretch Cargo Pants","price":950,"quantity":1,"size":"S","selectedSize":"S","color":"Black","category":"Curve, Bottoms"},{"id":21,"name":"Relaxed Fit Button-Down Shirt","price":450,"quantity":1,"size":"M","selectedSize":"M","color":"Brown","category":"Curve, Tops"}]'::jsonb, 'HIST-2025-00002',
        'SIMULATED-HISTORICAL SAMPLE 2025', '2025-05-16 16:20:00+08', '2025-05-22 16:20:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Hernandez', 'test.buyer.08@example.test', '+63 900 000 0008', '108 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'COD', 'Completed', 2199.00, '[{"id":1,"name":"Oversized Streetwear Hoodie","price":850,"quantity":2,"size":"L","selectedSize":"L","color":"Black","category":"Outerwear, Men"},{"id":22,"name":"Short Sleeve Knit Polo","price":499,"quantity":1,"size":"M","selectedSize":"M","color":"Blue","category":"Men, Tops"}]'::jsonb, 'HIST-2025-00003',
        'SIMULATED-HISTORICAL SAMPLE 2025', '2025-07-03 10:05:00+08', '2025-07-09 10:05:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Ignacio', 'test.buyer.09@example.test', '+63 900 000 0009', '109 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'GCash', 'Cancelled', 1470.00, '[{"id":24,"name":"Cropped Corduroy Jacket","price":920,"quantity":1,"size":"M","selectedSize":"M","color":"Brown","category":"Women, Outerwear"},{"id":5,"name":"Pleated Tennis Skirt","price":550,"quantity":1,"size":"M","selectedSize":"M","color":"White","category":"Bottoms, Women"}]'::jsonb, 'HIST-2025-00004',
        'SIMULATED-HISTORICAL SAMPLE 2025', '2025-10-11 14:47:00+08', null);

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Javier', 'test.buyer.10@example.test', '+63 900 000 0010', '110 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'COD', 'Completed', 2548.00, '[{"id":2,"name":"Slim Fit Denim Jacket","price":1250,"quantity":1,"size":"L","selectedSize":"L","color":"Blue","category":"Outerwear, Men, Women"},{"id":3,"name":"Basic Crew Neck Cotton Tee","price":350,"quantity":1,"size":"M","selectedSize":"M","color":"White","category":"Tops, Men, Women"},{"id":12,"name":"Ribbed Knit Crop Top","price":299,"quantity":2,"size":"S","selectedSize":"S","color":"White","category":"Women, Tops"},{"id":17,"name":"Elastic Drawstring Denim Shorts","price":350,"quantity":1,"size":"S","selectedSize":"S","color":"Blue","category":"Kids, Bottoms"}]'::jsonb, 'HIST-2025-00005',
        'SIMULATED-HISTORICAL SAMPLE 2025', '2025-12-06 19:02:00+08', '2025-12-12 19:02:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Lopez', 'test.buyer.11@example.test', '+63 900 000 0011', '111 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'COD', 'Completed', 1154.60, '[{"id":9,"name":"V-Neck Petal Sleeve Dress","price":580.35,"quantity":1,"size":"M","selectedSize":"M","color":"Light Green","category":"Women, Dresses"},{"id":10,"name":"Mini plain dress","price":574.25,"quantity":1,"size":"L","selectedSize":"L","color":"Green","category":"Women, Dresses"}]'::jsonb, 'HIST-2026-00001',
        'SIMULATED-HISTORICAL SAMPLE 2026', '2026-01-24 12:15:00+08', '2026-01-30 12:15:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Mercado', 'test.buyer.12@example.test', '+63 900 000 0012', '112 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'GCash', 'Completed', 1300.00, '[{"id":23,"name":"Zip-Front Windbreaker Jacket","price":850,"quantity":1,"size":"L","selectedSize":"L","color":"Black","category":"Women, Men, Outerwear"},{"id":25,"name":"Tropical Print Resort Cover-Up Shirt","price":450,"quantity":1,"size":"M","selectedSize":"M","color":"Tropical","category":"Women, Men, Beachwear"}]'::jsonb, 'HIST-2026-00002',
        'SIMULATED-HISTORICAL SAMPLE 2026', '2026-03-15 17:36:00+08', '2026-03-21 17:36:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Navarro', 'test.buyer.13@example.test', '+63 900 000 0013', '113 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'COD', 'Completed', 1569.00, '[{"id":4,"name":"Cargo Utility Pants","price":950,"quantity":1,"size":"M","selectedSize":"M","color":"olive green","category":"Bottoms, Men"},{"id":14,"name":"Oversized Graphic Streetwear Tee","price":399,"quantity":1,"size":"L","selectedSize":"L","color":"Gray","category":"Men, Tops"},{"id":16,"name":"Cotton Printed Graphic T-Shirt","price":220,"quantity":1,"size":"S","selectedSize":"S","color":"Black","category":"Tops, Kids"}]'::jsonb, 'HIST-2026-00003',
        'SIMULATED-HISTORICAL SAMPLE 2026', '2026-08-08 09:48:00+08', '2026-08-14 09:48:00+08');

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Ocampo', 'test.buyer.14@example.test', '+63 900 000 0014', '114 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'COD', 'Pending', 1570.00, '[{"id":24,"name":"Cropped Corduroy Jacket","price":920,"quantity":1,"size":"L","selectedSize":"L","color":"Brown","category":"Women, Outerwear"},{"id":13,"name":"High-Waisted Wide Leg Trousers","price":650,"quantity":1,"size":"M","selectedSize":"M","color":"Black","category":"Women, Bottoms"}]'::jsonb, 'HIST-2026-00004',
        'SIMULATED-HISTORICAL SAMPLE 2026', '2026-11-21 15:09:00+08', null);

insert into public.orders (org_id, customer_id, customer_name, customer_email, phone, address,
                          payment_method, status, total_amount, items, order_number,
                          notes, created_at, received_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), null, 'Test Buyer Pascual', 'test.buyer.15@example.test', '+63 900 000 0015', '115 Sample Street, Barangay Test, Quezon City, Metro Manila 1100',
        'GCash', 'Processing', 1300.00, '[{"id":1,"name":"Oversized Streetwear Hoodie","price":850,"quantity":1,"size":"M","selectedSize":"M","color":"Black","category":"Outerwear, Men"},{"id":21,"name":"Relaxed Fit Button-Down Shirt","price":450,"quantity":1,"size":"S","selectedSize":"S","color":"Brown","category":"Curve, Tops"}]'::jsonb, 'HIST-2026-00005',
        'SIMULATED-HISTORICAL SAMPLE 2026', '2026-12-05 11:27:00+08', null);

-- ---------------------------------------------------------------------------
-- 2. Order lines. Each order is found by its HIST- number, never by id.
-- ---------------------------------------------------------------------------
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00001'),
        1, 'Oversized Streetwear Hoodie', 'M', 'Black', 1, 850.00, '2024-01-18 10:25:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00001'),
        3, 'Basic Crew Neck Cotton Tee', 'L', 'White', 2, 350.00, '2024-01-18 10:25:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00001'),
        5, 'Pleated Tennis Skirt', 'S', 'White', 1, 550.00, '2024-01-18 10:25:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00002'),
        9, 'V-Neck Petal Sleeve Dress', 'S', 'Light Green', 1, 580.35, '2024-03-09 15:42:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00002'),
        12, 'Ribbed Knit Crop Top', 'M', 'White', 1, 299.00, '2024-03-09 15:42:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00003'),
        2, 'Slim Fit Denim Jacket', 'M', 'Blue', 1, 1250.00, '2024-06-22 09:08:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00003'),
        4, 'Cargo Utility Pants', 'L', 'olive green', 1, 950.00, '2024-06-22 09:08:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00003'),
        16, 'Cotton Printed Graphic T-Shirt', 'M', 'Black', 2, 220.00, '2024-06-22 09:08:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00004'),
        10, 'Mini plain dress', 'M', 'Green', 1, 574.25, '2024-09-14 18:34:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00004'),
        13, 'High-Waisted Wide Leg Trousers', 'S', 'Black', 1, 650.00, '2024-09-14 18:34:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00005'),
        8, 'V-neck Sweater', 'L', 'Blue', 1, 430.00, '2024-11-29 11:13:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00005'),
        11, 'Wedding Guest dress', 'M', 'Maroon', 1, 475.45, '2024-11-29 11:13:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00005'),
        23, 'Zip-Front Windbreaker Jacket', 'M', 'Black', 1, 850.00, '2024-11-29 11:13:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2024-00005'),
        26, 'Drawstring Board Shorts', 'L', 'Green', 1, 380.00, '2024-11-29 11:13:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00001'),
        14, 'Oversized Graphic Streetwear Tee', 'M', 'Gray', 2, 399.00, '2025-02-07 13:59:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00001'),
        15, 'Casual Utility Cargo Pants', 'L', 'Brown', 1, 890.00, '2025-02-07 13:59:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00002'),
        19, 'Wrap-Front V-Neck Maxi Dress', 'M', 'Black', 1, 890.00, '2025-05-16 16:21:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00002'),
        20, 'High-Rise Stretch Cargo Pants', 'S', 'Black', 1, 950.00, '2025-05-16 16:21:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00002'),
        21, 'Relaxed Fit Button-Down Shirt', 'M', 'Brown', 1, 450.00, '2025-05-16 16:21:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00003'),
        1, 'Oversized Streetwear Hoodie', 'L', 'Black', 2, 850.00, '2025-07-03 10:06:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00003'),
        22, 'Short Sleeve Knit Polo', 'M', 'Blue', 1, 499.00, '2025-07-03 10:06:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00004'),
        24, 'Cropped Corduroy Jacket', 'M', 'Brown', 1, 920.00, '2025-10-11 14:48:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00004'),
        5, 'Pleated Tennis Skirt', 'M', 'White', 1, 550.00, '2025-10-11 14:48:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00005'),
        2, 'Slim Fit Denim Jacket', 'L', 'Blue', 1, 1250.00, '2025-12-06 19:03:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00005'),
        3, 'Basic Crew Neck Cotton Tee', 'M', 'White', 1, 350.00, '2025-12-06 19:03:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00005'),
        12, 'Ribbed Knit Crop Top', 'S', 'White', 2, 299.00, '2025-12-06 19:03:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2025-00005'),
        17, 'Elastic Drawstring Denim Shorts', 'S', 'Blue', 1, 350.00, '2025-12-06 19:03:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00001'),
        9, 'V-Neck Petal Sleeve Dress', 'M', 'Light Green', 1, 580.35, '2026-01-24 12:16:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00001'),
        10, 'Mini plain dress', 'L', 'Green', 1, 574.25, '2026-01-24 12:16:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00002'),
        23, 'Zip-Front Windbreaker Jacket', 'L', 'Black', 1, 850.00, '2026-03-15 17:37:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00002'),
        25, 'Tropical Print Resort Cover-Up Shirt', 'M', 'Tropical', 1, 450.00, '2026-03-15 17:37:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00003'),
        4, 'Cargo Utility Pants', 'M', 'olive green', 1, 950.00, '2026-08-08 09:49:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00003'),
        14, 'Oversized Graphic Streetwear Tee', 'L', 'Gray', 1, 399.00, '2026-08-08 09:49:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00003'),
        16, 'Cotton Printed Graphic T-Shirt', 'S', 'Black', 1, 220.00, '2026-08-08 09:49:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00004'),
        24, 'Cropped Corduroy Jacket', 'L', 'Brown', 1, 920.00, '2026-11-21 15:10:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00004'),
        13, 'High-Waisted Wide Leg Trousers', 'M', 'Black', 1, 650.00, '2026-11-21 15:10:00+08');

insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00005'),
        1, 'Oversized Streetwear Hoodie', 'M', 'Black', 1, 850.00, '2026-12-05 11:28:00+08');
insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price, created_at)
values ((select id from public.orders where order_number = 'HIST-2026-00005'),
        21, 'Relaxed Fit Button-Down Shirt', 'S', 'Brown', 1, 450.00, '2026-12-05 11:28:00+08');

-- ---------------------------------------------------------------------------
-- 3. Stock ledger. products.stock is NOT changed. These rows explain the
--    stock position: opening balance + receipts - sales + returns = stock.
--    size is recorded for history only; products.size_stocks is not touched.
-- ---------------------------------------------------------------------------
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 1, null, 85, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 2, null, 107, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 3, null, 115, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 4, null, 97, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 5, null, 67, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 8, null, 93, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 9, null, 15, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 10, null, 54, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 11, null, 58, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 12, null, 80, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 13, null, 80, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 14, null, 77, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 15, null, 70, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 16, null, 22, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 17, null, 40, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 19, null, 64, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 20, null, 67, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 21, null, 67, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 22, null, 83, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 23, null, 62, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 24, null, 65, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 25, null, 86, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 26, null, 80, 'initial', 'HIST seed opening balance 2024-01-01', '2024-01-01 00:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 1, 'M', -1, 'sale', 'HIST seed HIST-2024-00001', '2024-01-18 10:29:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 3, 'L', -2, 'sale', 'HIST seed HIST-2024-00001', '2024-01-18 10:29:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 5, 'S', -1, 'sale', 'HIST seed HIST-2024-00001', '2024-01-18 10:29:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 1, 'M', 20, 'restock', 'HIST seed restock 2024', '2024-02-15 09:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 9, 'S', -1, 'sale', 'HIST seed HIST-2024-00002', '2024-03-09 15:46:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 12, 'M', -1, 'sale', 'HIST seed HIST-2024-00002', '2024-03-09 15:46:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 2, 'M', -1, 'sale', 'HIST seed HIST-2024-00003', '2024-06-22 09:12:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 4, 'L', -1, 'sale', 'HIST seed HIST-2024-00003', '2024-06-22 09:12:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 16, 'M', -2, 'sale', 'HIST seed HIST-2024-00003', '2024-06-22 09:12:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 9, 'M', 12, 'restock', 'HIST seed restock 2024', '2024-08-01 09:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 10, 'M', -1, 'sale', 'HIST seed HIST-2024-00004', '2024-09-14 18:38:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 13, 'S', -1, 'sale', 'HIST seed HIST-2024-00004', '2024-09-14 18:38:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 10, 'M', 1, 'return', 'HIST seed HIST-2024-00004 cancelled', '2024-09-15 18:38:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 13, 'S', 1, 'return', 'HIST seed HIST-2024-00004 cancelled', '2024-09-15 18:38:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 8, 'L', -1, 'sale', 'HIST seed HIST-2024-00005', '2024-11-29 11:17:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 11, 'M', -1, 'sale', 'HIST seed HIST-2024-00005', '2024-11-29 11:17:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 23, 'M', -1, 'sale', 'HIST seed HIST-2024-00005', '2024-11-29 11:17:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 26, 'L', -1, 'sale', 'HIST seed HIST-2024-00005', '2024-11-29 11:17:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 24, 'M', 25, 'restock', 'HIST seed restock 2025', '2025-01-20 09:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 14, 'M', -2, 'sale', 'HIST seed HIST-2025-00001', '2025-02-07 14:03:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 15, 'L', -1, 'sale', 'HIST seed HIST-2025-00001', '2025-02-07 14:03:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 19, 'M', -1, 'sale', 'HIST seed HIST-2025-00002', '2025-05-16 16:25:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 20, 'S', -1, 'sale', 'HIST seed HIST-2025-00002', '2025-05-16 16:25:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 21, 'M', -1, 'sale', 'HIST seed HIST-2025-00002', '2025-05-16 16:25:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 16, 'M', 30, 'restock', 'HIST seed restock 2025', '2025-06-10 09:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 1, 'L', -2, 'sale', 'HIST seed HIST-2025-00003', '2025-07-03 10:10:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 22, 'M', -1, 'sale', 'HIST seed HIST-2025-00003', '2025-07-03 10:10:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 5, 'M', -1, 'sale', 'HIST seed HIST-2025-00004', '2025-10-11 14:52:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 24, 'M', -1, 'sale', 'HIST seed HIST-2025-00004', '2025-10-11 14:52:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 5, 'M', 1, 'return', 'HIST seed HIST-2025-00004 cancelled', '2025-10-12 14:52:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 24, 'M', 1, 'return', 'HIST seed HIST-2025-00004 cancelled', '2025-10-12 14:52:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 2, 'L', -1, 'sale', 'HIST seed HIST-2025-00005', '2025-12-06 19:07:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 3, 'M', -1, 'sale', 'HIST seed HIST-2025-00005', '2025-12-06 19:07:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 12, 'S', -2, 'sale', 'HIST seed HIST-2025-00005', '2025-12-06 19:07:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 17, 'S', -1, 'sale', 'HIST seed HIST-2025-00005', '2025-12-06 19:07:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 9, 'M', -1, 'sale', 'HIST seed HIST-2026-00001', '2026-01-24 12:20:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 10, 'L', -1, 'sale', 'HIST seed HIST-2026-00001', '2026-01-24 12:20:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 23, 'L', -1, 'sale', 'HIST seed HIST-2026-00002', '2026-03-15 17:41:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 25, 'M', -1, 'sale', 'HIST seed HIST-2026-00002', '2026-03-15 17:41:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 23, 'M', 20, 'restock', 'HIST seed restock 2026', '2026-04-05 09:00:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 4, 'M', -1, 'sale', 'HIST seed HIST-2026-00003', '2026-08-08 09:53:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 14, 'L', -1, 'sale', 'HIST seed HIST-2026-00003', '2026-08-08 09:53:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 16, 'S', -1, 'sale', 'HIST seed HIST-2026-00003', '2026-08-08 09:53:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 13, 'M', -1, 'sale', 'HIST seed HIST-2026-00004', '2026-11-21 15:14:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 24, 'L', -1, 'sale', 'HIST seed HIST-2026-00004', '2026-11-21 15:14:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 1, 'M', -1, 'sale', 'HIST seed HIST-2026-00005', '2026-12-05 11:32:00+08');
insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_at)
values ((select id from public.organizations where slug = 'oasis-clothing'), 21, 'S', -1, 'sale', 'HIST seed HIST-2026-00005', '2026-12-05 11:32:00+08');

-- ---------------------------------------------------------------------------
-- End of sample.
-- commit;  -- uncomment only after approval
rollback;
