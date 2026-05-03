"use server";

import { db } from "@/lib/prisma";
import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { deductCreditsForAppointment } from "@/actions/credits";
import {
  addDays,
  addMinutes,
  format,
  isBefore,
  endOfDay,
} from "date-fns";

/**
 * =========================
 * BOOK APPOINTMENT (STREAM SAFE)
 * =========================
 */
export async function bookAppointment(formData) {
  const { userId } = await auth();

  if (!userId) throw new Error("Unauthorized");

  try {
    const patient = await db.user.findUnique({
      where: {
        clerkUserId: userId,
        role: "PATIENT",
      },
    });

    if (!patient) throw new Error("Patient not found");

    const doctorId = formData.get("doctorId");
    const startTime = new Date(formData.get("startTime"));
    const endTime = new Date(formData.get("endTime"));
    const patientDescription = formData.get("description") || null;

    if (!doctorId || !startTime || !endTime) {
      throw new Error("Missing required fields");
    }

    const doctor = await db.user.findUnique({
      where: {
        id: doctorId,
        role: "DOCTOR",
        verificationStatus: "VERIFIED",
      },
    });

    if (!doctor) throw new Error("Doctor not found");

    if (patient.credits < 2) {
      throw new Error("Insufficient credits");
    }

    // Check overlap
    const overlap = await db.appointment.findFirst({
      where: {
        doctorId,
        status: "SCHEDULED",
        OR: [
          { startTime: { lte: startTime }, endTime: { gt: startTime } },
          { startTime: { lt: endTime }, endTime: { gte: endTime } },
          { startTime: { gte: startTime }, endTime: { lte: endTime } },
        ],
      },
    });

    if (overlap) {
      throw new Error("Slot already booked");
    }

    // Stream-safe call ID (NO backend creation needed)
    const callId = `call-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;

    // Deduct credits
    const { success, error } = await deductCreditsForAppointment(
      patient.id,
      doctor.id
    );

    if (!success) throw new Error(error);

    const appointment = await db.appointment.create({
      data: {
        patientId: patient.id,
        doctorId: doctor.id,
        startTime,
        endTime,
        patientDescription,
        status: "SCHEDULED",
        videoSessionId: callId,
      },
    });

    revalidatePath("/appointments");

    return { success: true, appointment };
  } catch (err) {
    console.error("Booking error:", err);
    throw new Error(err.message || "Failed to book appointment");
  }
}

/**
 * =========================
 * STREAM TOKEN GENERATION
 * =========================
 */
export async function generateVideoToken(formData) {
  const { userId } = await auth();

  if (!userId) throw new Error("Unauthorized");

  try {
    const user = await db.user.findUnique({
      where: { clerkUserId: userId },
    });

    if (!user) throw new Error("User not found");

    const appointmentId = formData.get("appointmentId");

    const appointment = await db.appointment.findUnique({
      where: { id: appointmentId },
    });

    if (!appointment) throw new Error("Appointment not found");

    if (
      appointment.doctorId !== user.id &&
      appointment.patientId !== user.id
    ) {
      throw new Error("Not authorized");
    }

    if (appointment.status !== "SCHEDULED") {
      throw new Error("Appointment not active");
    }

    const now = new Date();
    const start = new Date(appointment.startTime);
    const diff = (start - now) / (1000 * 60);

    if (diff > 30) {
      throw new Error("Call opens 30 minutes before appointment");
    }

    // Simple token (replace with Stream SDK if needed)
    const token = user.id + "-" + Date.now();

    return {
      success: true,
      videoSessionId: appointment.videoSessionId,
      token,
      apiKey: process.env.STREAM_API_KEY,
      user: {
        id: user.id,
        name: user.name,
      },
    };
  } catch (err) {
    console.error("Token error:", err);
    throw new Error(err.message || "Failed to generate token");
  }
}

/**
 * =========================
 * GET DOCTOR
 * =========================
 */
export async function getDoctorById(doctorId) {
  try {
    const doctor = await db.user.findUnique({
      where: {
        id: doctorId,
        role: "DOCTOR",
        verificationStatus: "VERIFIED",
      },
    });

    if (!doctor) throw new Error("Doctor not found");

    return { doctor };
  } catch (err) {
    throw new Error("Failed to fetch doctor");
  }
}

/**
 * =========================
 * FIXED: AVAILABLE SLOTS (ARRAY OUTPUT)
 * =========================
 */
export async function getAvailableTimeSlots(doctorId) {
  try {
    const doctor = await db.user.findUnique({
      where: {
        id: doctorId,
        role: "DOCTOR",
        verificationStatus: "VERIFIED",
      },
    });

    if (!doctor) throw new Error("Doctor not found");

    const availability = await db.availability.findFirst({
      where: {
        doctorId: doctor.id,
        status: "AVAILABLE",
      },
    });

    if (!availability) throw new Error("No availability set");

    const now = new Date();

    const days = [
      now,
      addDays(now, 1),
      addDays(now, 2),
      addDays(now, 3),
    ];

    const lastDay = endOfDay(days[3]);

    const appointments = await db.appointment.findMany({
      where: {
        doctorId: doctor.id,
        status: "SCHEDULED",
        startTime: { lte: lastDay },
      },
    });

    const slotsArray = [];

    for (const day of days) {
      const dateKey = format(day, "yyyy-MM-dd");
      const slots = [];

      const start = new Date(availability.startTime);
      const end = new Date(availability.endTime);

      start.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
      end.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());

      let current = new Date(start);

      while (addMinutes(current, 30) <= end) {
        const next = addMinutes(current, 30);

        if (isBefore(current, now)) {
          current = next;
          continue;
        }

        const overlap = appointments.some((a) => {
          const aStart = new Date(a.startTime);
          const aEnd = new Date(a.endTime);

          return (
            (current >= aStart && current < aEnd) ||
            (next > aStart && next <= aEnd)
          );
        });

        if (!overlap) {
          slots.push({
            startTime: current.toISOString(),
            endTime: next.toISOString(),
            formatted: `${format(current, "h:mm a")} - ${format(
              next,
              "h:mm a"
            )}`,
          });
        }

        current = next;
      }

      // ✅ IMPORTANT: push ARRAY format (fixes reduce crash)
      slotsArray.push({
        date: dateKey,
        slots,
      });
    }

    return { days: slotsArray };
  } catch (err) {
    console.error(err);
    throw new Error("Failed to fetch slots");
  }
}