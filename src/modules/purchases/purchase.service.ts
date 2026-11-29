import Purchase from "./purchase.model.js";

class PurchaseService {
  // ===============================
  // GET USER LIBRARY
  // ===============================
  static async getUserLibrary(userId: string | undefined) {
    const purchases = await Purchase.find({
      userId,
      status: "completed",
    })
      .populate("book", "-fileUrl")
      .select("book") // fetch book info
      .sort({ paidAt: -1, createdAt: -1 });
    const seen = new Set<string>();
    return purchases.filter(({ book }) => {
      if (!book || seen.has(String(book._id))) return false;
      seen.add(String(book._id));
      return true;
    });
  }

  // ===============================
  // CHECK OWNERSHIP
  // ===============================
  static async hasUserPurchasedBook(userId: string, bookId: string) {
    const purchase = await Purchase.findOne({
      userId,
      book: bookId,
      status: "completed",
    });

    return !!purchase; // true or false
  }
}

export default PurchaseService;
