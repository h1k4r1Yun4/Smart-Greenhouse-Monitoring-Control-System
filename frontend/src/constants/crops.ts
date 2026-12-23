export interface CropThreshold {
  id: 'tomato' | 'lettuce' | 'strawberry' | 'melon';
  nameVi: string;
  nameEn: string;
  optimalTemp: { min: number; max: number }; // °C
  optimalHumidity: { min: number; max: number }; // %
  optimalSoilMoisture: { min: number; max: number }; // %
  optimalLightPercent: { min: number; max: number }; // %
  description: string;
  wateringAdvice: string;
  lightingAdvice: string;
}

export const DEFAULT_ZONE_THRESHOLDS = {
  id: 'custom',
  nameVi: 'Tiêu chuẩn nhà kính',
  nameEn: 'Greenhouse Standard',
  optimalTemp: { min: 18, max: 28 },
  optimalHumidity: { min: 55, max: 80 },
  optimalSoilMoisture: { min: 40, max: 75 },
  optimalLightPercent: { min: 35, max: 85 },
};

export const CROPS: Record<string, CropThreshold> = {
  tomato: {
    id: 'tomato',
    nameVi: 'Cà chua',
    nameEn: 'Tomato',
    optimalTemp: { min: 20, max: 28 },
    optimalHumidity: { min: 60, max: 75 },
    optimalSoilMoisture: { min: 65, max: 80 },
    optimalLightPercent: { min: 50, max: 90 },
    description: 'Ưa khí hậu ấm áp, ánh sáng mạnh và độ ẩm đất cao ổn định.',
    wateringAdvice: 'Duy trì độ ẩm đất 70-80%, tránh tưới đẫm làm ngập úng gốc.',
    lightingAdvice: 'Cần ít nhất 8-10 giờ ánh sáng mỗi ngày với cường độ trên 50%.',
  },
  lettuce: {
    id: 'lettuce',
    nameVi: 'Rau xà lách',
    nameEn: 'Lettuce',
    optimalTemp: { min: 15, max: 22 },
    optimalHumidity: { min: 60, max: 70 },
    optimalSoilMoisture: { min: 55, max: 70 },
    optimalLightPercent: { min: 35, max: 70 },
    description: 'Cây ưa mát, dễ bị đắng hoặc trổ ngồng nếu nhiệt độ trên 25°C.',
    wateringAdvice: 'Tưới đều đặn giữ ẩm nhẹ 60-70%, không để úng gốc.',
    lightingAdvice: 'Ánh sáng khuếch tán vừa phải 35-70%, tránh nắng gắt trưa.',
  },
  strawberry: {
    id: 'strawberry',
    nameVi: 'Dâu tây',
    nameEn: 'Strawberry',
    optimalTemp: { min: 18, max: 25 },
    optimalHumidity: { min: 65, max: 75 },
    optimalSoilMoisture: { min: 60, max: 75 },
    optimalLightPercent: { min: 40, max: 85 },
    description: 'Thích hợp khí hậu ôn đới, nhạy cảm với nấm mốc khi độ ẩm quá cao.',
    wateringAdvice: 'Tưới nhỏ giọt tại gốc giữ ẩm 60-75%, hạn chế ướt lá và quả.',
    lightingAdvice: 'Chiếu sáng 8-12 tiếng/ngày (40-85%), bổ sung đèn LED khi trời râm.',
  },
  melon: {
    id: 'melon',
    nameVi: 'Dưa lưới',
    nameEn: 'Melon',
    optimalTemp: { min: 25, max: 32 },
    optimalHumidity: { min: 50, max: 65 },
    optimalSoilMoisture: { min: 50, max: 65 },
    optimalLightPercent: { min: 65, max: 100 },
    description: 'Cây ưa nhiệt và khô thoáng, cần nhiều ánh sáng quang hợp tạo ngọt.',
    wateringAdvice: 'Tưới vừa phải giữ độ ẩm đất 50-65%, giảm nước giai đoạn chín.',
    lightingAdvice: 'Ánh sáng cao trên 65%, thông gió tốt để chống nấm.',
  },
};
