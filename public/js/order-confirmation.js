document.addEventListener("DOMContentLoaded", function () {
  var host = document.getElementById("confirmation-details"), result;
  try { result = JSON.parse(sessionStorage.getItem("fashionwe-last-order") || "null"); } catch (_) { result = null; }
  if (!result || !result.order) { host.textContent = "No recent order details are available in this browser. You can view order assistance on our contact page."; return; }
  sessionStorage.removeItem("fashionwe-last-order");
  var order = result.order, address = result.ship_to || {}, money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
  var reference = document.createElement("p"), item = document.createElement("p"), amount = document.createElement("p"), payment = document.createElement("p"), destination = document.createElement("p");
  reference.textContent = "Order reference: FW-" + String(order.id).padStart(8, "0");
  item.textContent = order.quantity + " × " + order.product_name + (order.product_color ? " — " + order.product_color : "") + (order.product_size ? " (" + order.product_size + ")" : "");
  amount.textContent = "Order total: " + money.format(order.total_minor / 100);
  payment.textContent = "Payment status: unpaid. No payment has been collected; this store has no payment gateway connected.";
  destination.textContent = "Delivery to: " + [address.door_no, address.area, address.district, address.state, address.pincode].filter(Boolean).join(", ");
  host.replaceChildren(reference, item, amount, payment, destination);
});
