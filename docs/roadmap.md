# Roadmap

## Version 1 (this repository)
- [x] Requirements and architecture
- [x] Multi-tenant database with Row-Level Security, audit log
- [x] Auth: owner/admin email sign-in, staff restaurant-code sign-in, rotating refresh tokens
- [x] Customer QR flow: menu, add-ons, cart, orders, live status, call waiter, bill, cash/digital payment, coupon, review
- [x] Kitchen board: live tickets, timers, sound, start/ready, remove item, sold-out switch
- [x] Waiter floor: calls, cash collection with change, ready-to-serve by table, table grid, assisted ordering
- [x] Manager: menu, tables + printable QR cards, staff, discounts, payment verification, reviews, offers, customers, today report
- [x] Owner: settings and branding, tax and service charge, payment details, finance report, expenses
- [x] Super admin: onboard restaurants, plans, suspend, subscription end dates
- [x] Loyalty points and coupons on digital payments
- [x] CI: unit + end-to-end tests, drift check, Docker build

## Next
1. Spend loyalty points on a bill (balance and value are already tracked).
2. Payment gateway adapter (JazzCash / Easypaisa merchant, Raast, PayFast or Safepay) to confirm digital payments automatically.
3. `PAY_FIRST` enforcement (kitchen sees an order only after payment).
4. WhatsApp follow-up of offers (click-to-send first, provider API later).
5. Printed kitchen order tickets (ESC/POS) as a backup to the board.
6. Self-service restaurant sign-up and SaaS subscription payments.
7. Multi-branch restaurants, takeaway/delivery, inventory, Urdu UI, FBR POS integration.
