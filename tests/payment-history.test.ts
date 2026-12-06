import { describe, expect, it, jest } from "@jest/globals";
import { getPaymentHistoryController } from "../src/modules/payments/payment.controller.js";
import Purchase from "../src/modules/purchases/purchase.model.js";
import Donation from "../src/modules/donations/donation.model.js";
import Subscription from "../src/modules/subscriptions/subscription.model.js";

describe("member payment history", () => {
  it("shows verified charges and excludes unpaid checkout attempts", async () => {
    const purchases = [{ _id: "purchase", status: "completed" }];
    const donations = [{ _id: "donation", status: "completed" }];
    const subscriptions = [{ _id: "subscription", paidAt: new Date() }];
    function historyQuery(rows: unknown[]) {
      const query = {
        select: () => query,
        populate: () => query,
        sort: () => query,
        lean: async () => rows,
      };
      return query as any;
    }
    const books = jest.spyOn(Purchase, "find").mockReturnValue(historyQuery(purchases));
    const gifts = jest.spyOn(Donation, "find").mockReturnValue(historyQuery(donations));
    const memberships = jest.spyOn(Subscription, "find").mockReturnValue(historyQuery(subscriptions));
    const response: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await getPaymentHistoryController({ userId: "member" } as any, response);
    expect(books).toHaveBeenCalledWith({
      userId: "member", status: { $in: ["completed", "duplicate"] },
    });
    expect(gifts).toHaveBeenCalledWith({ userId: "member", status: "completed" });
    expect(memberships).toHaveBeenCalledWith(expect.objectContaining({
      userId: "member",
      $or: expect.arrayContaining([{ paidAt: { $type: "date" } }]),
    }));
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith({ success: true, data: { purchases, donations, subscriptions } });
  });
});
