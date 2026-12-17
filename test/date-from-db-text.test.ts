import { describe, expect, it } from "vitest";
import { dateFromDbText } from "@/db/schema";

describe("dateFromDbText", () => {
  it("reads an offset with hours only (+05)", () => {
    expect(dateFromDbText("2027-03-01 17:00:00+05")).toEqual(new Date("2027-03-01T12:00:00.000Z"));
  });

  it("reads an offset with hours and minutes (+05:30)", () => {
    expect(dateFromDbText("2027-03-01 17:30:00+05:30")).toEqual(new Date("2027-03-01T12:00:00.000Z"));
  });

  it("discounts the seconds of an offset instead of dropping them (-03:00:17)", () => {
    // Local 08:59:43 at -03:00:17 is 12:00:00 UTC; dropping the 17s would read 11:59:43.
    expect(dateFromDbText("2027-03-01 08:59:43-03:00:17")).toEqual(new Date("2027-03-01T12:00:00.000Z"));
  });

  it("discounts positive offset seconds as well (+05:30:17)", () => {
    expect(dateFromDbText("2027-03-01 17:30:17+05:30:17")).toEqual(new Date("2027-03-01T12:00:00.000Z"));
  });

  it("keeps a historical offset with seconds exact (São Paulo 0099)", () => {
    expect(dateFromDbText("0099-12-01 08:53:32-03:06:28")).toEqual(new Date("0099-12-01T12:00:00.000Z"));
  });

  it("still reads a plain UTC offset and a year below 0100", () => {
    expect(dateFromDbText("0099-12-01 12:00:00+00")).toEqual(new Date("0099-12-01T12:00:00.000Z"));
  });
});
