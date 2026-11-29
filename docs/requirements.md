# DineFlow — Requirements Specification

Multi-tenant SaaS for QR table ordering, kitchen/waiter coordination, billing, loyalty and restaurant management.
Market: Pakistan (PKR, JazzCash / Easypaisa / Raast). "DineFlow" is a working name (`packages/shared/src/brand.ts`).

## 1. Product vision

A diner scans the QR code on their table, browses the restaurant's branded menu, orders, follows the order live,
views the bill, pays (digital or cash) and reviews food and service — without waiting for a waiter to take the order
or bring the bill. Kitchen, waiters, managers and owners see the same orders in real time; the SaaS owner runs the
platform for many restaurants.

## 2. Roles

| Role | Signs in with | Scope |
|---|---|---|
| Customer (diner) | No account. QR code → table session token in the browser. Phone number only for loyalty. | One table session |
| Kitchen | Restaurant code + username + password | One restaurant |
| Waiter | Restaurant code + username + password | One restaurant |
| Manager | Restaurant code + username + password | One restaurant |
| Owner | Email + password | One restaurant (full access) |
| Super Admin | Email + password | Whole platform, no restaurant data editing |

## 3. Functional requirements

### FR-C Customer
- **FR-C1** Scan the table QR code → menu of that restaurant opens, already bound to that table.
- **FR-C2** Browse categories, featured items, item photos/descriptions, prices; unavailable items are shown greyed out.
- **FR-C3** Choose add-ons/variants (e.g. "Half / Full", "Extra cheese"), quantity and a note per item.
- **FR-C4** Place an order. Several rounds per visit are allowed; all rounds go on one bill.
- **FR-C5** See live status of each order (Placed → Preparing → Ready → Served).
- **FR-C6** Call waiter / request bill with one tap.
- **FR-C7** View the itemised bill (subtotal, discount, service charge, tax, total, paid, balance).
- **FR-C8** Pay: (a) cash → waiter is alerted to collect; (b) digital (JazzCash, Easypaisa, Raast, card, bank) →
  until a gateway is connected, the customer enters the transaction ID and staff confirm it.
- **FR-C9** After the bill is paid, rate **food** and **service** separately (1–5 stars + comment).
- **FR-C10** After a confirmed **digital** payment, see the loyalty screen: points earned, current balance and an
  offer coupon for the next visit (when the restaurant has an active offer). Phone number links points across visits.
- **FR-C11** Redeem a coupon on a later bill.

### FR-K Kitchen
- **FR-K1** Live board of active orders, oldest first, with table label, items, add-ons, notes and elapsed time.
- **FR-K2** Move an order New → Preparing → Ready. Sound alert on new orders.
- **FR-K3** Mark an item unavailable ("86") so it disappears from ordering immediately.
- **FR-K4** Reject/cancel an order item that cannot be made, with a reason (removed from the bill).

### FR-W Waiter
- **FR-W1** Table-wise alerts for orders that are **Ready**; mark them **Served**.
- **FR-W2** Alerts for service requests: Call waiter, Request bill, Pay cash. Acknowledge and complete them.
- **FR-W3** Collect cash: confirm the pending cash payment (amount received) → bill updated.
- **FR-W4** Table overview (free / occupied / bill requested) and assisted ordering for a table.
- **FR-W5** Open / close a table session (required only when the restaurant enables "waiter must open table").

### FR-M Manager
- **FR-M1** Menu management: categories, items, prices, photos (URL), add-ons, featured flag, availability.
- **FR-M2** Tables & QR codes: create tables/areas, print QR codes, regenerate a QR code.
- **FR-M3** Staff accounts for Kitchen and Waiter (create, disable, reset password).
- **FR-M4** Live operations: all orders, open tables, service requests; cancel orders; apply bill discounts;
  confirm digital payments.
- **FR-M5** Reviews: list food & service reviews with averages; low ratings (≤ 2) are flagged.
- **FR-M6** Offers & loyalty settings: create offers (percent/fixed, minimum bill, validity days), points rate.
- **FR-M7** Daily activity: today's orders, sales, payments by method, cash collected per waiter.

### FR-O Owner
- **FR-O1** Everything a Manager can do.
- **FR-O2** Income/revenue reports by day and range; by payment method; top items.
- **FR-O3** Expenses: record, categorise, list, delete; profit = revenue − expenses.
- **FR-O4** Restaurant settings: branding (logo, colours), tax %, service charge %, payment timing,
  "waiter must open table", loyalty on/off. Manager accounts.
- **FR-O5** See subscription plan and expiry.

### FR-A Super Admin
- **FR-A1** Onboard a restaurant (creates restaurant + owner login) and list/search restaurants.
- **FR-A2** Suspend / reactivate a restaurant.
- **FR-A3** Plans (name, monthly price, table limit, staff limit) and assigning a plan + expiry date to a restaurant.
- **FR-A4** Platform overview: restaurants, active subscriptions, orders today.

### FR-B White-label branding
- **FR-B1** Logo, primary colour and accent colour per restaurant, applied to the customer menu and staff screens.
- **FR-B2** Featured / favourite items highlighted at the top of the menu.

## 4. Non-functional requirements

| ID | Requirement | How it is met |
|---|---|---|
| NFR-1 | Multi-device | Responsive Next.js web app, installable (PWA manifest); kitchen board optimised for tablets |
| NFR-2 | Speed / low latency | Menu endpoint is a single query; Socket.IO pushes order/status events (< 1 s); client polling fallback |
| NFR-3 | Usability | Role-specific screens, large touch targets, colour-coded statuses, sound alerts |
| NFR-4 | Multi-tenancy | Every tenant row carries `restaurant_id`; PostgreSQL Row-Level Security fails closed; runtime DB role cannot bypass RLS |
| NFR-5 | Reliability | Idempotent order & payment submission (`clientRequestId`); auto-reconnect + resync on socket reconnect; payment state machine prevents double payment |
| NFR-6 | Security / RBAC | Argon2id passwords, 15-min JWT + rotating refresh tokens with reuse detection, role guard on every route, signed customer session tokens, audit log for money actions, rate limiting |
| NFR-7 | Money correctness | All amounts are integer **paisa**; percentages are basis points; one shared, unit-tested bill calculator |
| NFR-8 | Privacy | Customer phone numbers stored per restaurant only; never shared across tenants |

## 5. Business rules (defaults — changeable)

1. **Table session.** Scanning a table's QR code opens (or joins) that table's single open session. At most one open
   session per table. The QR code holds a random token; regenerating it invalidates printed codes.
   Setting `requireWaiterToOpen` (default **off**): when on, customers can browse but cannot order until a waiter opens
   the table.
2. **Payment timing.** Default **pay after eating** (`PAY_AFTER`). The `PAY_FIRST` setting is stored in v1 and
   enforced in a later release (kitchen sees an order only once it is paid).
3. **Bill = all non-cancelled order items of the session.** Discount (fixed or %) applies to the subtotal; service
   charge is on the discounted subtotal; tax is on (discounted subtotal + service charge). Rounding: half-up to whole
   paisa at each step.
4. **Split payments.** Several payments may settle one bill; the session closes when confirmed payments ≥ total.
   Overpayment is recorded as change given (cash) — never stored as credit.
5. **Cash.** Customer taps "Pay cash" → pending cash payment + waiter alert → waiter confirms amount → confirmed.
6. **Digital (pre-gateway).** Customer submits method + transaction ID → pending → manager/owner/waiter confirms
   after checking their account. A gateway adapter will confirm automatically later.
7. **Loyalty.** Earned only on **confirmed digital** payments: `floor(amount / 100 PKR) × pointsPer100` (default 1).
   Each point is worth `pointValuePaisa` (default Rs 1) when redeemed. An active offer issues one coupon per paid
   session to the customer's phone (valid N days). Coupons are single use.
8. **Reviews.** One review per session, only after at least one order; food and service rated separately.
9. **Subscription.** When a restaurant's subscription has expired, customer ordering is blocked ("restaurant is not
   accepting online orders") and staff can still view data and settle open bills. Suspended restaurants cannot sign in.
10. **Order status flow.** `PLACED → PREPARING → READY → SERVED`; `CANCELLED` from PLACED/PREPARING (manager/kitchen).
    Items inside an order can be cancelled individually before READY.

## 6. Version 1 scope

In: everything above, dine-in, one location per restaurant, English UI.
Out (roadmap): spending loyalty points on a bill, payment gateway auto-confirmation, PAY_FIRST enforcement, multi-branch, takeaway/delivery, inventory,
Urdu UI, WhatsApp follow-up messages, web push, FBR POS integration, printed kitchen tickets.
