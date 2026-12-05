// Dữ liệu mẫu nạp sẵn cho trang Quà khuyến mãi — trích từ file CTKM của
// chủ shop (bản copy gửi ngày 05/12), sheet DANH SÁCH CTKM, đã cắt gọn mỗi
// chương trình còn tối đa ~18 dòng (cắt theo trọn bậc) cho bản demo nhẹ.
// Trường periods là lịch áp dụng đọc từ cột Thời gian của từng chương trình.
export const PROMO_SAMPLE_DATA = {
 "fileName": "CTKM_chung_nha__25_t12__1.xlsx",
 "importedAt": "dữ liệu mẫu nạp sẵn",
 "shop": "Nhà thuốc Upharma số 25",
 "period": "01/12-03/01/2027",
 "author": "Phạm Hà Nhật An",
 "programs": [
  {
   "title": "CHƯƠNG TRÌNH 1: QUÀ TẶNG ĐƠN HÀNG BẤT KỲ",
   "name": "BỐC QUÀ TO - MUA ĐÃ TAY",
   "time": "05/12-12/12/2026 và 24/12-03/01/2026",
   "thele": "",
   "headers": [
    "STT",
    "Nội Dung",
    "Giá Trị Đơn Từ (đ)",
    "Hình Thức KM",
    "Giá Trị KM (đ)",
    "Mã Hàng",
    "Tên Sản Phẩm",
    "ĐVT",
    "SL",
    "Giá Set",
    "Hạch Toán"
   ],
   "rows": [
    [
     1,
     "Đơn hàng bất kỳ từ 150K",
     150000,
     "Quà",
     8000,
     "TP04545",
     "Kẹo Muối Himalaya Bạc Hà Vị Chanh 15g H12",
     "Gói",
     6,
     8000,
     48000
    ],
    [
     null,
     null,
     null,
     "Quà",
     8000,
     "TP12105",
     "Kẹo sữa Zentokid Funny H25",
     "Gói",
     20,
     4500,
     90000
    ],
    [
     2,
     "Đơn hàng bất kỳ từ 300K",
     300000,
     "Voucher",
     15000,
     "Voucher",
     "Voucher 15K",
     "Cái",
     5,
     15000,
     75000
    ],
    [
     null,
     null,
     null,
     "Quà",
     19000,
     "MP12505",
     "Xà bông thơm Fresh hương hoa cỏ Aricamun 90g",
     "Hộp",
     5,
     18900,
     94500
    ],
    [
     null,
     null,
     null,
     "Quà",
     18000,
     "TP11842",
     "Mybicaltrol++ Sac Agimexpharm 40g",
     "Chai",
     10,
     18000,
     180000
    ],
    [
     null,
     null,
     null,
     "Quà",
     15000,
     "TB11856,TB12303",
     "Khẩu trang y tế Nebusal H10",
     "Hộp",
     10,
     15000,
     150000
    ],
    [
     null,
     null,
     null,
     "Quà",
     15000,
     "TC03468",
     "Nước Pocari Sweat 500ml",
     "Chai",
     10,
     13500,
     135000
    ],
    [
     3,
     "Đơn hàng bất kỳ từ 600K",
     600000,
     "Voucher",
     30000,
     "Voucher",
     "Voucher 30K",
     "Cái",
     5,
     30000,
     150000
    ],
    [
     null,
     null,
     null,
     "Quà",
     30000,
     null,
     "Bánh gạo An chà bông, 145.6g",
     "Gói",
     5,
     30200,
     151000
    ],
    [
     null,
     null,
     null,
     "Quà",
     30000,
     "TC09560,TC11378",
     "Bông tẩy trang Aricamun H90",
     "Cái",
     5,
     32000,
     160000
    ],
    [
     null,
     null,
     null,
     "Quà",
     30000,
     null,
     "Nước rửa chén bát Sunlight chanh 100, chai 750g",
     "Chai",
     5,
     26800,
     134000
    ],
    [
     null,
     null,
     null,
     "Quà",
     30000,
     "TC12468",
     "Tăm chỉ Laforin G50 (Ki.Works)",
     "Gói",
     5,
     25000,
     125000
    ],
    [
     null,
     null,
     null,
     "Quà",
     null,
     "TC10709",
     "Khăn giấy Upharma H180 (TP)",
     "Hộp",
     5,
     20000,
     100000
    ]
   ],
   "totalsRow": null,
   "notes": [
    "⚠ Không áp dụng cho các mã hàng: Ketosteril, Cerebrolysin.Voucher chỉ trừ trực tiếp cho đơn mua hàng hệ số và không áp dụng cho hàng quảng cáo: Eco, Thái Minh, sữa"
   ],
   "periods": [
    {
     "from": "2026-12-05",
     "to": "2026-12-12"
    },
    {
     "from": "2026-12-24",
     "to": "2027-01-03"
    }
   ],
   "rowMeta": [
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {}
   ]
  },
  {
   "title": "CHƯƠNG TRÌNH 2: QUÀ TẶNG ĐƠN HÀNG CÓ HÀNG HỆ SỐ 1",
   "name": "",
   "time": "05/12-12/12/2026 và 24/12-03/01/2026",
   "thele": "",
   "headers": [
    "STT",
    "Nội Dung",
    "Giá Trị Hàng HS1 Từ (đ)",
    "Hình Thức KM",
    "Giá Trị KM (đ)",
    "Mã Hàng",
    "Tên Sản Phẩm",
    "ĐVT",
    "SL",
    "Giá Set",
    "Hạch Toán",
    "",
    "0"
   ],
   "rows": [
    [
     1,
     "Đơn có hàng hệ số 1 từ 100,000đ",
     100000,
     "Voucher",
     15000,
     "Voucher",
     "Voucher 15K",
     "Cái",
     5,
     15000,
     75000,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     15000,
     "MP12505",
     "Xà bông thơm Fresh hương hoa cỏ Aricamun 90g",
     "Hộp",
     5,
     18900,
     94500,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     15000,
     "TP11842",
     "Mybicaltrol++ Sac Agimexpharm 40g",
     "Chai",
     10,
     18000,
     180000,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     15000,
     "TB11856,TB12303",
     "Khẩu trang y tế Nebusal H10",
     "Hộp",
     10,
     15000,
     150000,
     null,
     0
    ],
    [
     2,
     "Đơn có hàng hệ số 1 từ 200,000đ",
     200000,
     "Voucher",
     30000,
     "Voucher",
     "Voucher 30K",
     "Cái",
     5,
     30000,
     150000,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     30000,
     null,
     "Bánh gạo An chà bông, 145.6g",
     "Gói",
     5,
     30200,
     151000,
     null,
     151000
    ],
    [
     null,
     null,
     null,
     "Quà",
     30000,
     "TC09560,TC11378",
     "Bông tẩy trang Aricamun H90",
     "Cái",
     6,
     32000,
     192000,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     30000,
     null,
     "Nước rửa chén bát Sunlight chanh 100, chai 750g",
     "Chai",
     5,
     26800,
     134000,
     null,
     134000
    ],
    [
     null,
     null,
     null,
     "Quà",
     30000,
     "TC12468",
     "Tăm chỉ Laforin G50 (Ki.Works)",
     "Gói",
     5,
     25000,
     125000,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     30000,
     "TC10709",
     "Khăn giấy Upharma H180 (TP)",
     "Hộp",
     6,
     20000,
     120000,
     null,
     0
    ],
    [
     3,
     "Đơn có hàng hệ số 1 từ 300,000đ",
     300000,
     "Voucher",
     45000,
     "Voucher",
     "Voucher 45K",
     "Cái",
     5,
     45000,
     225000,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     45000,
     "TC11785",
     "Khăn ướt ZenGreen G100",
     "Gói",
     5,
     42000,
     210000,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     45000,
     "TB11945",
     "Khẩu trang y tế 4 lớp Nebusal H50",
     "Hộp",
     5,
     39000,
     195000,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     45000,
     "TP12125",
     "Lysibac Sus 5ml H10 (tặng)",
     "Hộp",
     5,
     40000,
     200000,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     45000,
     null,
     "Nước ngọt Pepsi không calo vị chanh, lốc 6 chai, 390ml",
     "Lốc",
     4,
     42400,
     169600,
     null,
     169600
    ],
    [
     null,
     null,
     null,
     "Quà",
     45000,
     "TP06168",
     "Hạt nêm Knorr thịt thăn xương ống và tủy, gói 400g",
     "Gói",
     2,
     34000,
     68000,
     null,
     0
    ],
    [
     null,
     null,
     null,
     "Quà",
     45000,
     "TB10247",
     "Hexami Newlight plus Eye drops 1ml H4 Box x 5 (SĐK-25)",
     "Set 5 tép",
     5,
     47500,
     237500,
     null,
     0
    ]
   ],
   "totalsRow": null,
   "notes": [
    "⚠ Voucher chỉ trừ trực tiếp cho đơn mua. Voucher chỉ áp dụng cho hàng hệ số"
   ],
   "periods": [
    {
     "from": "2026-12-05",
     "to": "2026-12-12"
    },
    {
     "from": "2026-12-24",
     "to": "2027-01-03"
    }
   ],
   "rowMeta": [
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {}
   ]
  },
  {
   "title": "CHƯƠNG TRÌNH 3: ĐẾN LÀ CÓ QUÀ (Sự Kiện / Khai Trương)",
   "name": "NEBUSAL BẢO VỆ SỨC KHOẺ",
   "time": "13/12 đến ngày 23/12",
   "thele": "",
   "headers": [
    "STT",
    "Thời Gian",
    "Quà Tặng / Voucher",
    "Điều Kiện",
    "SL",
    "Ghi Chú"
   ],
   "rows": [
    [
     1,
     "Từ 13/10 đến ngày 21/10",
     "Khẩu trang y tế Nebusal H10 -TB11856,TB12303",
     "Đơn từ 200.000đ trở lên",
     1,
     "GIỚI THIỆU ĐẾN KHÁCH HÀNG DÒNG SẢN PHẨM NEBUSAL MỚI\r\n5 suất/ ngày"
    ]
   ],
   "totalsRow": null,
   "notes": [
    "⚠ Mỗi khách hàng nhận quà 1 lần trong suốt chương trình."
   ],
   "periods": [
    {
     "from": "2026-12-13",
     "to": "2026-12-23"
    }
   ],
   "rowMeta": [
    {}
   ]
  },
  {
   "title": "CHƯƠNG TRÌNH 4: VÒNG QUAY MAY MẮN",
   "name": "",
   "time": "",
   "thele": "Đơn hàng từ ...đ được 1 lần quay, 100% cơ hội trúng quà. Thời gian: từ ngày ... đến ngày ...",
   "headers": [
    "STT",
    "Mã SP",
    "Tên Quà Vòng Quay",
    "ĐVT",
    "Giá Hạch Toán",
    "Xác Suất (%)"
   ],
   "rows": [
    [
     1,
     "",
     "",
     "",
     "",
     ""
    ],
    [
     2,
     "",
     "",
     "",
     "",
     ""
    ],
    [
     3,
     "",
     "",
     "",
     "",
     ""
    ],
    [
     4,
     "",
     "",
     "",
     "",
     ""
    ],
    [
     5,
     "",
     "",
     "",
     "",
     ""
    ],
    [
     6,
     "",
     "",
     "",
     "",
     ""
    ],
    [
     7,
     "",
     "",
     "",
     "",
     ""
    ],
    [
     8,
     "",
     "",
     "",
     "",
     ""
    ],
    [
     9,
     "",
     "",
     "",
     "",
     ""
    ]
   ],
   "totalsRow": [
    "TỔNG XÁC SUẤT (phải = 100%):",
    null,
    null,
    null,
    null,
    0
   ],
   "notes": [
    "⚠ Tổng xác suất phải bằng đúng 100%. Mỗi lượt quay chỉ trúng 1 phần thưởng."
   ],
   "periods": [],
   "rowMeta": [
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {}
   ]
  },
  {
   "title": "CHƯƠNG TRÌNH 5: MUA 1 TẶNG 1",
   "name": "",
   "time": "",
   "thele": "",
   "headers": [
    "STT",
    "Mã SP Mua",
    "Tên SP Khách Mua",
    "Mã SP Tặng",
    "Tên SP Tặng",
    "ĐVT",
    "SL Tặng",
    "Điều Kiện"
   ],
   "rows": [
    [
     1,
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     2,
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     3,
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     4,
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     5,
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     6,
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     7,
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ]
   ],
   "totalsRow": null,
   "notes": [
    "⚠ Mỗi SP mua chỉ được tặng 1 SP. Ghi rõ số lượng mua tối thiểu nếu có."
   ],
   "periods": [],
   "rowMeta": [
    {},
    {},
    {},
    {},
    {},
    {},
    {}
   ]
  },
  {
   "title": "CHƯƠNG TRÌNH 6: MUA COMBO TẶNG QUÀ",
   "name": "",
   "time": "",
   "thele": "",
   "headers": [
    "STT",
    "Mã SP A",
    "Tên SP A",
    "Mã SP B",
    "Tên SP B",
    "Mã Quà C",
    "Tên Quà C / Voucher",
    "SL Quà",
    "Điều Kiện"
   ],
   "rows": [
    [
     1,
     "",
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     2,
     "",
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     3,
     "",
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     4,
     "",
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     5,
     "",
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     6,
     "",
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ],
    [
     7,
     "",
     "",
     "",
     "",
     "",
     "",
     1,
     ""
    ]
   ],
   "totalsRow": null,
   "notes": [
    "⚠ Phải mua đủ SP A và SP B mới được nhận quà C. Ghi rõ số lượng từng SP cần mua."
   ],
   "periods": [],
   "rowMeta": [
    {},
    {},
    {},
    {},
    {},
    {},
    {}
   ]
  },
  {
   "title": "CHƯƠNG TRÌNH 4: BỐC THĂM MAY MẮN",
   "name": "Bốc thăm May mắn",
   "time": "13/12 đến ngày 23/12",
   "thele": "Đơn hàng từ 200.000đ (hàng hệ số) được 1 lần quay, 100% cơ hội trúng quà.",
   "headers": [
    "STT",
    "Mã SP",
    "Tên Quà Vòng Quay",
    "ĐVT",
    "Giá Hạch Toán",
    "Xác Suất (%)",
    "Thành tiền"
   ],
   "rows": [
    [
     1,
     "TB08844",
     "BCS Durex 001 H3",
     1,
     288000,
     0.025,
     288000
    ],
    [
     2,
     "TC05215,TC04898,TC04902,TC05216,TC05737",
     "Kẹo play các loại",
     3,
     30000,
     0.075,
     90000
    ],
    [
     3,
     "TC03744,TC03743,TC03741,TC03742,TC03760",
     "Nước Pororo 235ml",
     4,
     19000,
     0.1,
     76000
    ],
    [
     4,
     "MP08630",
     "Gel rửa mặt Eucerin Dermopure Clinical Purifying Cleanser 200ml",
     1,
     358000,
     0.025,
     358000
    ],
    [
     5,
     "TP12105",
     "Kẹo sữa Zentokid Funny hương cam H25x10",
     10,
     6000,
     0.25,
     60000
    ],
    [
     6,
     "TP11171, TP10939",
     "Kẹo dẻo Ích Nhi",
     10,
     6500,
     0.25,
     65000
    ],
    [
     7,
     "TP06168",
     "Thạch ăn liền Cjel Filatos H20",
     1,
     90000,
     0.025,
     90000
    ],
    [
     8,
     "TP11842",
     "Mybicaltrol++ Sac Agimexpharm 40g",
     5,
     18000,
     0.125,
     90000
    ],
    [
     9,
     "TC08418",
     "Glukan hương vải 265ml",
     5,
     12000,
     0.125,
     60000
    ]
   ],
   "totalsRow": [
    "TỔNG XÁC SUẤT (phải = 100%):",
    null,
    null,
    null,
    null,
    1,
    1177000
   ],
   "notes": [
    "⚠ Tổng xác suất phải bằng đúng 100%. Mỗi lượt quay chỉ trúng 1 phần thưởng."
   ],
   "periods": [
    {
     "from": "2026-12-13",
     "to": "2026-12-23"
    }
   ],
   "rowMeta": [
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {}
   ]
  }
 ]
};
