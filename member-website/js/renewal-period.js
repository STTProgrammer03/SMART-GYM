const malaysiaOffsetMs = 8 * 60 * 60 * 1000;
const renewalDateFormat = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", year: "numeric"
});

function projectRenewalPeriod(currentEnd, plan, now = Date.now()) {
    const expiry = new Date(currentEnd ?? Number.NaN);
    const active = expiry.getTime() > now;
    const duration = Number(plan.durationValue ?? plan.durationDays);
    const unit = plan.durationUnit || (plan.durationDays ? "DAYS" : "");
    if (!Number.isInteger(duration) || duration < 1) return null;

    if (unit === "MINUTES") {
        const start = active ? expiry : new Date(now);
        return { expiry, start, end: new Date(start.getTime() + duration * 60_000) };
    }
    if (unit !== "DAYS" && unit !== "MONTHS") return null;

    const startMY = new Date((active ? expiry.getTime() : now) + malaysiaOffsetMs);
    if (active) startMY.setUTCHours(24, 0, 0, 0);
    const endMY = new Date(startMY);
    if (unit === "DAYS") {
        endMY.setUTCDate(endMY.getUTCDate() + duration - 1);
    } else {
        const day = endMY.getUTCDate();
        endMY.setUTCDate(1);
        endMY.setUTCMonth(endMY.getUTCMonth() + duration);
        const lastDay = new Date(Date.UTC(endMY.getUTCFullYear(), endMY.getUTCMonth() + 1, 0)).getUTCDate();
        endMY.setUTCDate(Math.min(day, lastDay) - 1);
    }
    endMY.setUTCHours(23, 59, 59, 999);
    return {
        expiry,
        start: new Date(startMY.getTime() - malaysiaOffsetMs),
        end: new Date(endMY.getTime() - malaysiaOffsetMs)
    };
}
