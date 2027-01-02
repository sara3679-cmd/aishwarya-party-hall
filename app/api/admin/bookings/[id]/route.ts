import { bookingEndDate, bookingSlotsOverlap, isBookingDate, isBookingTime, shiftBookingDate } from "../../../../../lib/booking-slot";
import { and, eq, gte, lte, ne } from "drizzle-orm";
import { ensureBookingCustomerColumns, getDb } from "../../../../../db";
import { bookings, expenses } from "../../../../../db/schema";
import { mysqlPool } from "../../../../../db";
import { getStaffSession } from "../../../../admin-auth";
import { syncHallBookingCalendar } from "../../../../../lib/calendar-sync";
import { bookingPaymentHistory } from "../../../../../lib/booking-payments";

function todayInChennai() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function titleCase(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-IN").replace(/(^|\s)\p{L}/gu, (letter) => letter.toLocaleUpperCase("en-IN"));
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const staff = await getStaffSession(request);
  if (!staff) return Response.json({ error: "Please sign in" }, { status: 401 });
  if (staff.role !== "admin") return Response.json({ error: "Administrator access required" }, { status: 403 });
  await ensureBookingCustomerColumns();
  const { id } = await context.params;
  const bookingId = Number(id);
  if (!Number.isInteger(bookingId)) return Response.json({ error: "Invalid booking" }, { status: 400 });
  const [booking] = await getDb().select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!booking) return Response.json({ error: "Booking not found" }, { status: 404 });
  return Response.json({ booking: { ...booking, paymentHistory: bookingPaymentHistory(booking.paymentHistory, booking.advanceReceived) } });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const staff = await getStaffSession(request);
  if (!staff) return Response.json({ error: "Please sign in" }, { status: 401 });
  if (staff.role !== "admin") return Response.json({ error: "Administrator access required" }, { status: 403 });
  await ensureBookingCustomerColumns();
  const { id } = await context.params;
  const bookingId = Number(id);
  if (!Number.isInteger(bookingId)) return Response.json({ error: "Invalid booking" }, { status: 400 });
  const db = getDb();
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!booking) return Response.json({ error: "Booking not found" }, { status: 404 });
  if (booking.status === "cancelled") return Response.json({ error: "This booking is already cancelled" }, { status: 409 });
  let payload: Record<string, unknown> = {};
  try { payload = await request.json() as Record<string, unknown>; } catch { /* Older clients may send an empty DELETE request. */ }
  const refundAmount = Number(payload.refundAmount ?? 0);
  const refundDate = String(payload.refundDate ?? todayInChennai());
  const paymentMethod = String(payload.paymentMethod ?? "").trim();
  const refundNote = String(payload.refundNote ?? "").trim();
  if (!Number.isInteger(refundAmount) || refundAmount < 0 || refundAmount > booking.advanceReceived) {
    return Response.json({ error: `Refund must be between ₹0 and ₹${booking.advanceReceived.toLocaleString("en-IN")} (amount received)` }, { status: 400 });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(refundDate)) return Response.json({ error: "Enter a valid refund date" }, { status: 400 });
  if (refundAmount > 0 && !["Cash", "UPI", "Bank transfer", "Card", "Other"].includes(paymentMethod)) {
    return Response.json({ error: "Choose a valid refund payment method" }, { status: 400 });
  }
  let refundExpenseId: number | undefined;
  if (refundAmount > 0) {
    const result = await db.insert(expenses).values({
      orderId: "", expenseDate: refundDate, location: booking.location as "Padi" | "Korattur",
      category: "Booking Refund",
      description: `Refund for booking ${booking.billNo || booking.id} — ${booking.customerName} — ${paymentMethod}${refundNote ? ` — ${refundNote}` : ""}`,
      amount: refundAmount,
    });
    refundExpenseId = Number(result[0].insertId);
  }
  try {
    const result = await mysqlPool().execute("UPDATE bookings SET status = 'cancelled' WHERE id = ?", [bookingId]);
    if (Number((result[0] as { affectedRows?: number }).affectedRows ?? 0) !== 1) throw new Error("Booking could not be cancelled");
  } catch (error) {
    if (refundExpenseId) await db.delete(expenses).where(eq(expenses.id, refundExpenseId));
    throw error;
  }
  const calendarSync = await syncHallBookingCalendar("delete", booking);
  return Response.json({ ok: true, calendarSync, refundAmount, refundExpenseId });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const staff = await getStaffSession(request);
  if (!staff) return Response.json({ error: "Please sign in" }, { status: 401 });
  if (staff.role !== "admin") return Response.json({ error: "Administrator access required" }, { status: 403 });
  await ensureBookingCustomerColumns();
  const { id } = await context.params;
  const bookingId = Number(id);
  if (!Number.isInteger(bookingId)) return Response.json({ error: "Invalid booking" }, { status: 400 });
  const [current] = await getDb().select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!current) return Response.json({ error: "Booking not found" }, { status: 404 });
  const balance = current.amount - current.advanceReceived;
  if (balance <= 0) return Response.json({ booking: current });
  const history = bookingPaymentHistory(current.paymentHistory, current.advanceReceived);
  history.push({ amount: balance, date: todayInChennai(), method: "Not specified", note: "Marked received from Booking Expenses & Revenue.", legacy: false });
  const [result] = await mysqlPool().execute(
    "UPDATE bookings SET advance_received = ?, payment_history = ? WHERE id = ? AND advance_received = ? AND status = 'confirmed'",
    [current.amount, JSON.stringify(history), bookingId, current.advanceReceived],
  );
  if (Number((result as { affectedRows?: number }).affectedRows ?? 0) !== 1) return Response.json({ error: "This booking changed while recording the payment. Refresh and try again." }, { status: 409 });
  const [booking] = await getDb().select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  return Response.json({ booking });
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const staff = await getStaffSession(request);
  if (!staff) return Response.json({ error: "Please sign in" }, { status: 401 });
  if (staff.role !== "admin") return Response.json({ error: "Administrator access required" }, { status: 403 });
  await ensureBookingCustomerColumns();
  const { id } = await context.params;
  const bookingId = Number(id);
  const payload = await request.json() as Record<string, string>;
  const location = payload.location?.trim();
  const bookingDate = payload.bookingDate?.trim();
  const startTime = payload.startTime?.trim();
  const endTime = payload.endTime?.trim();
  const billNo = payload.billNo?.trim();
  const functionName = payload.functionName ? titleCase(payload.functionName) : "";
  const comment = (payload.comment ?? "").trim().slice(0, 1000);
  const customerName = payload.customerName ? titleCase(payload.customerName) : "";
  const mobile = payload.mobile?.replace(/\s+/g, "").trim();
  const mobile2 = payload.mobile2?.replace(/\s+/g, "").trim() ?? "";
  const address = payload.address?.trim() ?? "";
  if (mobile2 && !/^\+?[0-9]{10,13}$/.test(mobile2)) return Response.json({ error: "Enter a valid second mobile number" }, { status: 400 });
  const amount = Number(payload.amount ?? 0);
  if (!Number.isInteger(bookingId) || !location || !["Padi", "Korattur"].includes(location) || !bookingDate || !startTime || !endTime || !billNo || !functionName || !customerName || !mobile) return Response.json({ error: "Complete all booking details" }, { status: 400 });
  if (!isBookingDate(bookingDate)) return Response.json({ error: "Enter a valid booking date" }, { status: 400 });
  if (!isBookingTime(startTime) || !isBookingTime(endTime)) return Response.json({ error: "Enter valid booking times" }, { status: 400 });
  if (startTime === endTime) return Response.json({ error: "Start and end times must be different" }, { status: 400 });
  if (!/^\+?[0-9]{10,13}$/.test(mobile)) return Response.json({ error: "Enter a valid mobile number" }, { status: 400 });
  if (!Number.isInteger(amount) || amount < 0) return Response.json({ error: "Enter a valid total amount" }, { status: 400 });

  const db = getDb();
  const [previousBooking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!previousBooking) return Response.json({ error: "Booking not found" }, { status: 404 });
  if (amount < previousBooking.advanceReceived) return Response.json({ error: `Total amount cannot be less than the ₹${previousBooking.advanceReceived.toLocaleString("en-IN")} already received` }, { status: 400 });
  const slot = { bookingDate, startTime, endTime };
  const nearbyBookings = await db
    .select({ bookingDate: bookings.bookingDate, startTime: bookings.startTime, endTime: bookings.endTime })
    .from(bookings)
    .where(and(
      eq(bookings.location, location as "Padi" | "Korattur"),
      gte(bookings.bookingDate, shiftBookingDate(bookingDate, -1)),
      lte(bookings.bookingDate, bookingEndDate(slot)),
      ne(bookings.status, "cancelled"),
      ne(bookings.id, bookingId),
    ));
  const conflict = nearbyBookings.find((booking) => bookingSlotsOverlap(slot, booking));

  if (conflict) return Response.json({ error: "The edited date and time overlap another booking" }, { status: 409 });

  await db.update(bookings).set({ location: location as "Padi" | "Korattur", bookingDate, startTime, endTime, billNo, functionName, comment, customerName, mobile, mobile2, address, amount: Math.round(amount) }).where(eq(bookings.id, bookingId));
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  const calendarSync = await syncHallBookingCalendar("upsert", booking, previousBooking);
  return Response.json({ booking, calendarSync });
}
