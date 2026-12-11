require("dotenv").config({ quiet: true });

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");

const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// Kết nối MongoDB với username là MSSV, password là MSSV, dbname là it4409

// Đọc từ biến môi trường, KHÔNG để chuỗi dự phòng chứa mật khẩu
const MONGO_URI = process.env.MONGO_URI;
const PORT = process.env.PORT || 3001;
const MAX_LIMIT = 100;

if (!MONGO_URI) {
    console.error("Thiếu biến môi trường MONGO_URI");
    process.exit(1);
}

const UserSchema = new mongoose.Schema({
    name: {
        type: String,
        required: [true, "Tên không được để trống"],
        trim: true,
        minlength: [2, "Tên phải có ít nhất 2 ký tự"]
    },
    age: {
        type: Number,
        required: [true, "Tuổi không được để trống"],
        min: [0, "Tuổi phải >= 0"],
        validate: {
            validator: Number.isInteger,
            message: "Tuổi phải là số nguyên"
        }
    },
    email: {
        type: String,
        required: [true, "Email không được để trống"],
        trim: true,
        lowercase: true,
        match: [/^\S+@\S+\.\S+$/, "Email không hợp lệ"]
    },
    address: {
        type: String,
        trim: true
    }
});
const User = mongoose.model("User", UserSchema, "users");

// Escape ký tự đặc biệt của regex: search="(" không làm crash server,
// và tránh người dùng tự gửi regex phức tạp (ReDoS)
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isValidId = (id) => /^[a-f\d]{24}$/i.test(id);

const pickUserFields = (body) => {
    const data = {};
    ["name", "age", "email", "address"].forEach((key) => {
        if (body[key] !== undefined && body[key] !== null) data[key] = body[key];
    });
    return data;
};

const handleError = (res, err) => {
    if (err.name === "ValidationError") {
        const messages = Object.values(err.errors).map((e) => e.message).join(", ");
        return res.status(400).json({ error: messages });
    }
    if (err.name === "CastError") {
        return res.status(400).json({ error: `Giá trị không hợp lệ cho trường ${err.path}` });
    }
    if (err.code === 11000) {
        return res.status(409).json({ error: "Email đã tồn tại" });
    }
    console.error(err);
    return res.status(500).json({ error: "Lỗi máy chủ" });
};

app.get("/", (req, res) => {
    res.json({ status: "ok", message: "User CRUD API đang chạy. Xem /api/users" });
});

// GET /api/users?page=1&limit=5&search=nguyen
app.get("/api/users", async (req, res) => {
    try {
        // Lấy query params + giới hạn page >= 1, 1 <= limit <= MAX_LIMIT
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 5, 1), MAX_LIMIT);
        const search = (req.query.search || "").toString().trim();

        // Tạo query filter cho search (name, email, address; không phân biệt hoa thường)
        const keyword = escapeRegex(search);
        const filter = search
            ? {
                $or: [
                    { name: { $regex: keyword, $options: "i" } },
                    { email: { $regex: keyword, $options: "i" } },
                    { address: { $regex: keyword, $options: "i" } }
                ]
            }
            : {};

        // Tính skip
        const skip = (page - 1) * limit;

        // Query song song bằng Promise.all; sort theo _id để thứ tự ổn định
        // (bản ghi tạo trước đứng trước → dữ liệu bản thân ở vị trí đầu tiên)
        const [users, total] = await Promise.all([
            User.find(filter).sort({ _id: 1 }).skip(skip).limit(limit),
            User.countDocuments(filter)
        ]);
        const totalPages = Math.ceil(total / limit);

        res.json({
            page,
            limit,
            total,
            totalPages,
            data: users
        });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /api/users
app.post("/api/users", async (req, res) => {
    try {
        const newUser = await User.create(pickUserFields(req.body));
        res.status(201).json({
            message: "Tạo người dùng thành công",
            data: newUser
        });
    } catch (err) {
        handleError(res, err);
    }
});

// PUT /api/users/:id
app.put("/api/users/:id", async (req, res) => {
    try {
        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(400).json({ error: "ID không hợp lệ" });
        }

        // Chỉ cập nhật các trường được truyền vào
        const updateData = pickUserFields(req.body);
        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({ error: "Không có dữ liệu để cập nhật" });
        }

        const updatedUser = await User.findByIdAndUpdate(
            id,
            updateData,
            { new: true, runValidators: true } // Quan trọng
        );
        if (!updatedUser) {
            return res.status(404).json({ error: "Không tìm thấy người dùng" });
        }
        res.json({
            message: "Cập nhật người dùng thành công",
            data: updatedUser
        });
    } catch (err) {
        handleError(res, err);
    }
});

// DELETE /api/users/:id
app.delete("/api/users/:id", async (req, res) => {
    try {
        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(400).json({ error: "ID không hợp lệ" });
        }

        const deletedUser = await User.findByIdAndDelete(id);
        if (!deletedUser) {
            return res.status(404).json({ error: "Không tìm thấy người dùng" });
        }
        res.json({ message: "Xóa người dùng thành công" });
    } catch (err) {
        handleError(res, err);
    }
});

app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed") {
        return res.status(400).json({ error: "Body JSON không hợp lệ" });
    }
    console.error(err);
    res.status(500).json({ error: "Lỗi máy chủ" });
});

mongoose
    .connect(MONGO_URI)
    .then(() => {
        console.log("Connected to MongoDB");
        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });
    })
    .catch((err) => {
        console.error("MongoDB Error:", err.message);
        process.exit(1);
    });