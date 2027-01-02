import { bookingEndDate, bookingSlotsOverlap, isBookingDate, isBookingTime, shiftBookingDate } from "../../../../lib/booking-slot";
import { and, asc, desc, eq, gte, lte, ne } from "drizzle-orm";
import { ensureBookingCustomerColumns, getDb } from "../../../../db";
import { bookings } from "../../../../db/schema";
import { getStaffSession } from "../../../admin-auth";
import { formatTimeRange12Hour } from "../../../../lib/format-time";
import { syncHallBookingCalendar } from "../../../../lib/calendar-sync";
import { BOOKING_PAYMENT_METHODS, bookingPaymentHistory } from "../../../../lib/booking-payments";

function todayInChennai() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function titleCase(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-IN").replace(/(^|\s)\p{L}/gu, (letter) => letter.toLocaleUpperCase("en-IN"));
}

export async function GET(request: Request) {
  const staff = await getStaffSession(request);
  if (!staff) return Response.json({ error: "Please sign in" }, { status: 401 });
  try {
    await ensureBookingCustomerColumns();
    const includeHistory = staff.role === "admin" && new URL(request.url).searchParams.get("history") === "all";
    const rows = includeHistory
      ? await getDb().select().from(bookings).orderBy(asc(bookings.bookingDate), asc(bookings.startTime))
      : await getDb().select().from(bookings).where(gte(bookings.bookingDate, `${todayInChennai().slice(0, 7)}-01`)).orderBy(asc(bookings.bookingDate), asc(bookings.startTime));
    const safeRows = staff.role === "admin"
      ? rows.map((booking) => ({ ...booking, paymentHistory: bookingPaymentHistory(booking.paymentHistory, booking.advanceReceived) }))
      : rows.map(({ amount: _amount, advanceReceived: _advance, paymentHistory: _history, ...booking }) => booking);
    const nextBillNumbers: Record<string, string> = {};
    if (staff.role === "admin") {
      for (const location of ["Padi", "Korattur"] as const) {
        const [last] = await getDb().select({ billNo: bookings.billNo }).from(bookings)
          .where(eq(bookings.location, location)).orderBy(desc(bookings.id)).limit(1);
        const match = last?.billNo?.match(/^(.*?)(\d+)$/);
        nextBillNumbers[location] = match
          ? match[1] + (BigInt(match[2]) + BigInt(1)).toString().padStart(match[2].length, "0")
          : last ? "" : "1";
      }
    }
    return Response.json({ bookings: safeRows, role: staff.role, nextBillNumbers });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to load bookings" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const staff = await getStaffSession(request);
  if (!staff) return Response.json({ error: "Please sign in" }, { status: 401 });
  if (staff.role !== "admin") return Response.json({ error: "Administrator access required" }, { status: 403 });
  try {
    await ensureBookingCustomerColumns();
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
    const mobile2 = payload.mobile2?.replace(/\s+/g, "").trim();
    const address = payload.address?.trim();
    const paymentDate = payload.paymentDate?.trim() || todayInChennai();
    const paymentMethod = payload.paymentMethod?.trim() || "Cash";
    if (mobile2 && !/^\+?[0-9]{10,13}$/.test(mobile2)) return Response.json({ error: "Enter a valid second mobile number" }, { status: 400 });
    const amount = Number(payload.amount ?? 0);
    const advanceReceived = Number(payload.advanceReceived ?? 0);

    if (!location || !["Padi", "Korattur"].includes(location) || !bookingDate || !startTime || !endTime || !billNo || !functionName || !customerName || !mobile) {
      return Response.json({ error: "Complete all booking details" }, { status: 400 });
    }
    if (!isBookingDate(bookingDate)) return Response.json({ error: "Enter a valid booking date" }, { status: 400 });
    if (!isBookingTime(startTime) || !isBookingTime(endTime)) return Response.json({ error: "Enter valid booking times" }, { status: 400 });
    if (startTime === endTime) return Response.json({ error: "Start and end times must be different" }, { status: 400 });
    if (bookingDate < todayInChennai()) return Response.json({ error: "Past dates cannot be booked" }, { status: 400 });
    if (!/^\+?[0-9]{10,13}$/.test(mobile)) return Response.json({ error: "Enter a valid mobile number" }, { status: 400 });
    if (!Number.isFinite(amount) || !Number.isFinite(advanceReceived) || amount < 0 || advanceReceived < 0) return Response.json({ error: "Enter valid amount details" }, { status: 400 });
    if (advanceReceived > amount) return Response.json({ error: "Advance received cannot exceed total amount" }, { status: 400 });
    if (advanceReceived > 0 && (!isBookingDate(paymentDate) || !(BOOKING_PAYMENT_METHODS as readonly string[]).includes(paymentMethod))) return Response.json({ error: "Enter valid initial payment details" }, { status: 400 });

    const db = getDb();
    const slot = { bookingDate, startTime, endTime };
    const nearbyBookings = await db
      .select({ bookingDate: bookings.bookingDate, startTime: bookings.startTime, endTime: bookings.endTime })
      .from(bookings)
      .where(and(
        eq(bookings.location, location as "Padi" | "Korattur"),
        gte(bookings.bookingDate, shiftBookingDate(bookingDate, -1)),
        lte(bookings.bookingDate, bookingEndDate(slot)),
        ne(bookings.status, "cancelled"),
      ));
    const conflict = nearbyBookings.find((booking) => bookingSlotsOverlap(slot, booking));

    if (conflict) {
      return Response.json({ error: `This hall is already booked on ${conflict.bookingDate} from ${formatTimeRange12Hour(conflict.startTime, conflict.endTime)}` }, { status: 409 });
    }

    const bookingValues = {
      location: location as "Padi" | "Korattur",
      bookingDate,
      startTime,
      endTime,
      billNo,
      functionName,
      comment,
      customerName,
      mobile,
      mobile2: mobile2 ?? "",
      address: address ?? "",
      createdAt: new Date().toISOString().slice(0, 19).replace("T", " "),
      amount: Math.round(amount),
      advanceReceived: Math.round(advanceReceived),
      paymentHistory: JSON.stringify(advanceReceived > 0 ? [{ amount: Math.round(advanceReceived), date: paymentDate, method: paymentMethod, note: "", legacy: false }] : []),
      cctvPassword: location === "Padi" ? crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase() : "",
      status: "confirmed" as const,
    };

    const result = await db.insert(bookings).values(bookingValues);
    const bookingId = Number(result[0].insertId);
    const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);

    const calendarSync = await syncHallBookingCalendar("upsert", booking);
    return Response.json({ booking, calendarSync }, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to save booking" }, { status: 500 });
  }
}
