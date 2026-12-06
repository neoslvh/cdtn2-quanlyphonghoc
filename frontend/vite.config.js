import http from 'node:http';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Khi chạy npm run dev, các lời gọi /api được chuyển sang backend ở cổng 3000.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: process.env.API_TARGET || 'http://localhost:3000',
        // Giữ Host gốc để backend ghi đúng địa chỉ giao diện vào mã QR (FR-05).
        changeOrigin: false,
        // Proxy của Vite 8 trên Node 24 thỉnh thoảng treo phần thân của phản hồi lớn (vd. GET /api/users khoảng 70 KB)
        // khi dùng lại kết nối keep-alive tới backend. Mỗi lời gọi mở kết nối mới thì hết treo; chỉ ảnh hưởng môi trường dev.
        agent: new http.Agent({ keepAlive: false }),
      },
    },
  },
});