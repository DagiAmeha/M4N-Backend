import { Request, Response } from "express";
import { stat } from "node:fs/promises";
import BookService from "./book.service.js";
import jwt from "jsonwebtoken";
import { ENV } from "../../config/env.js";
import { privateBookFilePath, uploadedBookFileRef, uploadedMediaUrl } from "../../middlewares/upload.js";

// ================= STORE =================

export class BookController {
  // GET /books
  static async getBooks(req: Request, res: Response) {
    try {
      const books = await BookService.getAllBooks();

      res.json({
        success: true,
        data: books,
      });
    } catch {
      res.status(500).json({ success: false });
    }
  }

  // ================= DETAILS =================

  // GET /books/:id
  static async getBook(req: Request, res: Response) {
    try {
      const book = await BookService.getBookById(req.params.bookId);

      if (!book) {
        return res.status(404).json({ message: "Book not found" });
      }

      res.json({ success: true, data: book });
    } catch {
      res.status(500).json({ success: false });
    }
  }

  // ================= ADMIN CREATE =================

  // POST /books
  static async createBook(req: Request, res: Response) {
    try {
      const files = req.files as
        | {
            coverImage?: Express.Multer.File[];
            file?: Express.Multer.File[];
          }
        | undefined;

      const coverPath = files?.coverImage
        ? uploadedMediaUrl(files.coverImage[0], req)
        : req.body.coverImage;
      const filePath = files?.file
        ? uploadedBookFileRef(files.file[0])
        : req.body.fileUrl || req.body.file;

      if (!coverPath || !filePath) {
        return res.status(400).json({
          success: false,
          message: "Both cover image and book file are required",
        });
      }

      const payload = {
        ...req.body,
        coverImage: coverPath,
        fileUrl: filePath,
      };

      const book = await BookService.createBook(payload);

      res.status(201).json({ success: true, data: book });
    } catch (error) {
      res.status(400).json({
        success: false,
        message:
          error instanceof Error ? error.message : "Book creation failed",
      });
    }
  }

  // ================= READ ONLINE =================

  // Stream directly to the authenticated reader without issuing a shareable URL.
  static async readPurchasedPdf(req: Request<{ bookId: string }>, res: Response) {
    const { bookId } = req.params;
    const userId = req.userId;
    res.set("Cache-Control", "private, no-store");
    if (!userId) return res.status(401).json({ message: "Sign in to access your books." });
    if (req.emailVerified === false) {
      return res.status(403).json({ message: "Verify your email to access your books." });
    }
    if (!/^[0-9a-f]{24}$/i.test(bookId)) {
      return res.status(404).json({ message: "Book not found." });
    }

    try {
      if (!await BookService.canUserReadBook(userId, bookId)) {
        return res.status(403).json({ message: "Purchase this book before reading it." });
      }
      const book = await BookService.getBookByIdToRead(bookId);
      const file = book?.fileUrl ? privateBookFilePath(book.fileUrl) : undefined;
      if (!file || !await stat(file).then((entry) => entry.isFile(), () => false)) {
        return res.status(404).json({ message: "This book’s PDF is unavailable." });
      }
      res.set("X-Content-Type-Options", "nosniff").type("application/pdf");
      return res.sendFile(file, { cacheControl: false });
    } catch {
      return res.status(500).json({ message: "Couldn’t open this book. Try again." });
    }
  }

  // GET /books/:bookId/read
  static async readBook(req: Request, res: Response) {
    try {
      const userId = req.userId; // Ensure this is populated by your auth middleware
      const bookId = req.params.bookId;

      const canRead = await BookService.canUserReadBook(userId, bookId);

      if (!canRead) {
        return res.status(403).json({
          message: "You must purchase this book first",
        });
      }

      const book = await BookService.getBookByIdToRead(bookId);

      if (!book || !book.fileUrl) {
        return res.status(404).json({ message: "Book file not found" });
      }

      if (!book.fileUrl.startsWith("private:")) {
        return res.status(409).json({ success: false, message: "This book file must be uploaded again by an administrator" });
      }
      const signedUrl =
        (() => {
            const token = jwt.sign(
              { kind: "book-file", bookId, reference: book.fileUrl },
              ENV.JWT_SECRET,
              { expiresIn: "1h" },
            );
            const origin = process.env.BASE_URL?.trim() || `${req.protocol}://${req.get("host")}`;
            return `${origin.replace(/\/+$/, "")}/api/books/${encodeURIComponent(bookId as string)}/file?token=${encodeURIComponent(token)}`;
          })();

      res.json({
        success: true,
        fileUrl: signedUrl,
      });
    } catch (error) {
      console.error("Read Error:", error);
      res.status(500).json({ success: false });
    }
  }

  // GET /books/:bookId/file?token=... - short-lived link returned by /read
  static async servePrivateBook(req: Request, res: Response) {
    try {
      if (typeof req.query.token !== "string") return res.status(401).json({ success: false });
      const claims = jwt.verify(req.query.token, ENV.JWT_SECRET) as {
        kind?: string; bookId?: string; reference?: string;
      };
      if (claims.kind !== "book-file" || claims.bookId !== req.params.bookId || !claims.reference) {
        return res.status(403).json({ success: false });
      }
      const filePath = privateBookFilePath(claims.reference);
      if (!filePath) return res.status(403).json({ success: false });
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.sendFile(filePath);
    } catch {
      return res.status(403).json({ success: false, message: "Invalid or expired book link" });
    }
  }

  // ================= ADMIN UPDATE =================

  // PUT /books/:id
  static async updateBook(req: Request, res: Response) {
    try {
      const files = req.files as
        | {
            coverImage?: Express.Multer.File[];
            file?: Express.Multer.File[];
          }
        | undefined;

      const coverPath = files?.coverImage
        ? uploadedMediaUrl(files.coverImage[0], req)
        : undefined;
      const filePath = files?.file ? uploadedBookFileRef(files.file[0]) : undefined;

      const payload: any = { ...req.body };

      if (coverPath) payload.coverImage = coverPath;
      if (filePath) payload.fileUrl = filePath;

      const book = await BookService.updateBook(req.params.id, payload);

      if (!book) {
        return res.status(404).json({ message: "Book not found" });
      }

      res.json({ success: true, data: book });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Book update failed",
      });
    }
  }

  // ================= ADMIN DELETE =================

  // DELETE /books/:id
  static async deleteBook(req: Request, res: Response) {
    try {
      const book = await BookService.deleteBook(req.params.id);

      if (!book) {
        return res.status(404).json({ message: "Book not found" });
      }

      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false });
    }
  }
}
