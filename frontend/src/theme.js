// Bảng màu và phông chữ lấy theo nhận diện của vlu.edu.vn: đỏ #D72134, xanh đen #101129, chữ #171414.
export const theme = {
  token: {
    colorPrimary: '#D72134',
    colorInfo: '#1F2251',
    colorTextBase: '#171414',
    colorTextHeading: '#101129',
    // Chữ phụ, chú thích và chữ gợi ý đạt tương phản 4.5:1 trên nền trắng (WCAG AA).
    colorTextSecondary: '#63647F',
    colorTextDescription: '#63647F',
    colorTextTertiary: '#63647F',
    colorTextPlaceholder: '#707084',
    // Đỏ của nút nguy hiểm và thông báo lỗi đậm hơn mặc định để chữ đỏ trên nền trắng đủ tương phản.
    colorError: '#CF1322',
    colorBorder: '#C8CFEF',
    borderRadius: 8,
    fontFamily: "'Plus Jakarta Sans', 'Segoe UI', sans-serif",
    controlHeight: 42,
  },
  components: {
    Button: { fontWeight: 600 },
    Form: { labelColor: '#101129' },
  },
};
