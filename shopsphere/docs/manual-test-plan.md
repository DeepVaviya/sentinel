# ShopSphere manual test plan

Automated tests cover the services. This checklist covers what needs a person and a browser.

**Setup.** From the repository root:

1. Run `npm run shop:db:up`, then `npm run shop:seed`. Note the printed demo passwords; they are also saved in `shopsphere/.demo-credentials`.
2. Run `npm run shop:dev`.
3. Open http://localhost:5174.

Keep the terminal visible: each process's logs are labelled.

## 1. Browsing (signed out)

1. **Home** shows the hero with three product photos, the promise strip, a scrollable category row with product counts, "Most loved" (8 featured products) and "New arrivals".
2. **Product cards** lift their image on hover and show brand, name, rating, price, MRP and a discount. Sold-out cards show "Sold out" and a disabled bag button.
3. **Shop** (`/products`) shows 24 per page. Test the filters:
   - "In stock only", a min/max price, and two brands.
   - Each filter appears as a chip; "Clear all" resets them.
   - The URL updates. Reload and the filters persist.
   - Sort by price both ways and check the order.
   - Go to page 2.
4. **Search** from the header for `headphones`: results appear with a product count. Search for `xyzzy`: the empty state suggests changing the search. A partial word such as `kett` should still find kettles ("showing partial matches").
5. **Categories**: 12 cards with counts. Open one: breadcrumb, description, filters.
6. **Product page**:
   - gallery thumbnails switch the image
   - the photo credit links to Unsplash
   - price, discount, stock note, highlights, specifications
   - "You may also like" shows similar products
   - an unknown slug (`/products/nope`) shows "Product not found"
7. **Signed-out actions.** Clicking the heart or "Add to cart" goes to the login page with a `next` link back to the product, and shows a toast.
8. **Mobile** (DevTools device mode, about 390 px):
   - The menu opens a drawer with search, categories and account links. Escape or the backdrop closes it.
   - The filters open as a bottom sheet.
   - Nothing overflows horizontally.
9. **Images offline.** Block `images.unsplash.com` in DevTools (Network › Block request domain) and reload: the grey placeholder replaces every photo and the layout stays intact.

## 2. Account

1. **Register** with an invalid email, a short password and a password without a digit: each shows an inline error. Register properly: you land signed in, and the avatar initial appears.
2. **Register again** with the same email: "An account with this email already exists".
3. **Sign out** (avatar menu), then sign in with a wrong password: a generic error. Then sign in with the demo customer.
4. **Cookies.** In DevTools › Application › Cookies:
   - `shopsphere_session` is HttpOnly and SameSite=Lax.
   - `shopsphere_csrf` is readable.
   - Local Storage contains no token.
5. **Profile** (`/account`): change the name and save. Enter a phone of `12345`: validation error. Use a valid 10-digit number starting with 6–9.
6. **Password.** Enter a wrong current password: an error on that field. Change it properly: the toast shows how many other sessions were signed out. A second browser signed in as the same user is now signed out.
7. **Addresses.** Add, edit and remove addresses. Make one the default. Invalid PIN code (`012345`) or no state selected: inline errors.

## 3. Cart and wishlist

1. Add a product twice from the product page with quantity 2: the cart badge animates and shows the count.
2. **Cart page:**
   - Use + and − (the limit is 10 per product and never exceeds stock).
   - Remove a line, use "Save for later" (it moves to the wishlist), and clear the cart.
   - The summary shows the MRP total, discount, shipping (free from ₹999, otherwise ₹49 with an "Add ₹X more" hint) and the total.
3. **Price safety.** In the admin panel (another browser), change the price of an item in the cart. Reload the cart: the new price is used.
4. **Stock safety.** Set an item's stock to 1 in admin while the cart has 2 of it. The cart shows "Only 1 left…" and Checkout is disabled until fixed.
5. **Wishlist:** heart toggles on cards and product pages, the wishlist page lists items, "Move to cart" works, and a sold-out item cannot be moved.

## 4. Checkout and orders (all payments simulated)

1. **Payment notice.** Checkout shows the yellow "Simulated payments" notice. Confirm there are **no** card, UPI ID or PIN fields anywhere.
2. **UPI · Approve:** the button reads "Pay ₹… (simulated)". On success you reach the confirmation with the order number, the cart is empty, and product stock dropped (see admin inventory).
3. **Card · Decline:** the confirmation says "Payment didn't go through". Retry with Approve: the order becomes Confirmed. The order page lists two payment attempts (Declined, Paid).
4. **UPI · Time out:** waits about 4 s, then shows a payment failure. Retry or cancel.
5. **Cash on delivery:** confirmed immediately; the payment shows "Pay on delivery".
6. **Double submit.** Double-click "Place order" quickly, or throttle the network to Slow 3G and click twice: only one order is created (check Orders).
7. **Order details:**
   - the tracking bar and history timeline
   - items, totals, address, and payments with references
   - the page refreshes itself every 10 s while the order is moving
8. **Cancel a confirmed order:** the dialog explains the refund. Afterwards the order shows Cancelled, the payment Refunded, and stock is returned.
9. **Simulated courier.** Leave a confirmed order: after about 2 minutes it becomes Shipped, about 5 minutes later Delivered (COD becomes "Collected on delivery").
10. **Inbox** (`/account?tab=inbox`): one email per step (confirmed, shipped, delivered, payment failed, cancelled). There are no duplicates, and the unread dot clears when opened.
11. **Order history:** status filter chips, pagination, and empty states for a status with no orders.

## 5. Admin (sign in as the demo admin)

1. **Access.** A customer opening `/admin` is sent home. The admin sees "Admin dashboard" in the avatar menu.
2. **Overview:**
   - Switch 7 / 30 / 90 days: tiles, the revenue chart and status bars change.
   - Hover a revenue bar: the tooltip shows the date, amount and order count. Tab onto the bars with the keyboard: the same tooltip appears.
   - "Table" switches the chart to a data table.
   - Latest orders link to the order pages.
3. **Products:**
   - search, category and status filters
   - "New product" with missing fields shows errors; with MRP below the price shows an MRP error; a valid product creates it (check it in the store)
   - edit the price: the store shows the new price on the next load (cache invalidated)
   - archive: the product disappears from the store but old orders still show it; restore brings it back
4. **Inventory:** filter low or out of stock. Use −, + and Set; Enter also saves. Removing more than is in stock is refused. The stock-value-by-category bars sum sensibly.
5. **Orders:** search by order number or customer, filter by status. On a confirmed order:
   - add a note and mark it shipped, then delivered (the history shows the note and "ShopSphere team")
   - a delivered order offers no actions
   - cancelling a confirmed order refunds it
6. **Customers:** sign-ups chart with its table view, search, and per-customer orders, spend and last order.
7. **Payments:** captured, refunded, attempts and failure-rate tiles; breakdowns by status and method; filters; failure reasons and gateway times.
8. **Background jobs:**
   - Counts update every 5 s. Place an order in another browser and watch `order-confirmation` and `notifications` complete.
   - "Run inventory reconciliation" completes a job.
   - The Failed jobs panel normally says "No failed jobs". Failure tracking and Retry are covered by `jobs.test.ts`; if a job does fail (for example while a service was restarting), Retry re-runs it.

## 6. Resilience and observability (terminal and curl, no browser needed)

1. `curl http://127.0.0.1:5000/ready` lists six healthy services. Each service's `/health`, `/ready` and `/metrics` (ports 5001–5006) answer.
2. Run `docker stop shopsphere-redis`:
   - the shop still browses (cache fails open)
   - `/ready` reports Redis down with a 503
   - `docker start shopsphere-redis` restores it
3. **Correlation ID.** Place an order and copy its `X-Correlation-Id` (DevTools › Network › checkout › response headers). Search the terminal for it: the gateway, order, product, cart and payment request logs and the worker job logs all carry it.
4. **Redaction.** No log line contains a password, a session token, a full email address or a cookie.
5. `curl http://127.0.0.1:5002/products` without the internal token returns 401: services cannot be called directly.
6. **Rate limit.** 31 rapid wrong logins within 15 minutes give "Too many attempts".

## 7. Both apps together

Run `npm run db:up`, then `npm run dev:all`: Sentinel on 5173 and ShopSphere on 5174 both work and their logs are labelled. If a port is busy, the launcher names it and exits.
