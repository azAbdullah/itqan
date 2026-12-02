import type { Method } from '../src/domain/clock';

export interface City {
  id: string; name: string; latitude: number; longitude: number; timeZone: string; method: Method;
}

const c = (id: string, name: string, latitude: number, longitude: number, timeZone: string, method: Method): City =>
  ({ id, name, latitude, longitude, timeZone, method });

export const CITIES: City[] = [
  c('makkah', 'مكة المكرمة', 21.4225, 39.8262, 'Asia/Riyadh', 'UmmAlQura'),
  c('madinah', 'المدينة المنورة', 24.4672, 39.6111, 'Asia/Riyadh', 'UmmAlQura'),
  c('riyadh', 'الرياض', 24.7136, 46.6753, 'Asia/Riyadh', 'UmmAlQura'),
  c('jeddah', 'جدة', 21.4858, 39.1925, 'Asia/Riyadh', 'UmmAlQura'),
  c('dammam', 'الدمام', 26.4207, 50.0888, 'Asia/Riyadh', 'UmmAlQura'),
  c('abha', 'أبها', 18.2164, 42.5053, 'Asia/Riyadh', 'UmmAlQura'),
  c('cairo', 'القاهرة', 30.0444, 31.2357, 'Africa/Cairo', 'Egyptian'),
  c('alexandria', 'الإسكندرية', 31.2001, 29.9187, 'Africa/Cairo', 'Egyptian'),
  c('mansoura', 'المنصورة', 31.0409, 31.3785, 'Africa/Cairo', 'Egyptian'),
  c('tanta', 'طنطا', 30.7865, 31.0004, 'Africa/Cairo', 'Egyptian'),
  c('assiut', 'أسيوط', 27.181, 31.1837, 'Africa/Cairo', 'Egyptian'),
  c('aswan', 'أسوان', 24.0889, 32.8998, 'Africa/Cairo', 'Egyptian'),
  c('dubai', 'دبي', 25.2048, 55.2708, 'Asia/Dubai', 'Dubai'),
  c('abudhabi', 'أبوظبي', 24.4539, 54.3773, 'Asia/Dubai', 'Dubai'),
  c('doha', 'الدوحة', 25.2854, 51.531, 'Asia/Qatar', 'Qatar'),
  c('kuwait', 'الكويت', 29.3759, 47.9774, 'Asia/Kuwait', 'Kuwait'),
  c('manama', 'المنامة', 26.2285, 50.586, 'Asia/Bahrain', 'UmmAlQura'),
  c('muscat', 'مسقط', 23.588, 58.3829, 'Asia/Muscat', 'MuslimWorldLeague'),
  c('sanaa', 'صنعاء', 15.3694, 44.191, 'Asia/Aden', 'UmmAlQura'),
  c('baghdad', 'بغداد', 33.3152, 44.3661, 'Asia/Baghdad', 'MuslimWorldLeague'),
  c('amman', 'عمّان', 31.9454, 35.9284, 'Asia/Amman', 'MuslimWorldLeague'),
  c('quds', 'القدس', 31.7683, 35.2137, 'Asia/Hebron', 'MuslimWorldLeague'),
  c('gaza', 'غزة', 31.5017, 34.4668, 'Asia/Gaza', 'MuslimWorldLeague'),
  c('damascus', 'دمشق', 33.5138, 36.2765, 'Asia/Damascus', 'MuslimWorldLeague'),
  c('beirut', 'بيروت', 33.8938, 35.5018, 'Asia/Beirut', 'MuslimWorldLeague'),
  c('khartoum', 'الخرطوم', 15.5007, 32.5599, 'Africa/Khartoum', 'Egyptian'),
  c('tripoli', 'طرابلس', 32.8872, 13.1913, 'Africa/Tripoli', 'Egyptian'),
  c('tunis', 'تونس', 36.8065, 10.1815, 'Africa/Tunis', 'MuslimWorldLeague'),
  c('algiers', 'الجزائر', 36.7538, 3.0588, 'Africa/Algiers', 'MuslimWorldLeague'),
  c('rabat', 'الرباط', 34.0209, -6.8416, 'Africa/Casablanca', 'MuslimWorldLeague'),
  c('nouakchott', 'نواكشوط', 18.0735, -15.9582, 'Africa/Nouakchott', 'MuslimWorldLeague'),
  c('mogadishu', 'مقديشو', 2.0469, 45.3182, 'Africa/Mogadishu', 'MuslimWorldLeague'),
  c('istanbul', 'إسطنبول', 41.0082, 28.9784, 'Europe/Istanbul', 'Turkey'),
  c('karachi', 'كراتشي', 24.8607, 67.0011, 'Asia/Karachi', 'Karachi'),
  c('kualalumpur', 'كوالالمبور', 3.139, 101.6869, 'Asia/Kuala_Lumpur', 'Singapore'),
  c('jakarta', 'جاكرتا', -6.2088, 106.8456, 'Asia/Jakarta', 'Singapore'),
  c('london', 'لندن', 51.5074, -0.1278, 'Europe/London', 'MoonsightingCommittee'),
  c('paris', 'باريس', 48.8566, 2.3522, 'Europe/Paris', 'MuslimWorldLeague'),
  c('berlin', 'برلين', 52.52, 13.405, 'Europe/Berlin', 'MuslimWorldLeague'),
  c('newyork', 'نيويورك', 40.7128, -74.006, 'America/New_York', 'NorthAmerica'),
  c('toronto', 'تورونتو', 43.6532, -79.3832, 'America/Toronto', 'NorthAmerica'),
  c('losangeles', 'لوس أنجلوس', 34.0522, -118.2437, 'America/Los_Angeles', 'NorthAmerica'),
];

export const cityById = new Map(CITIES.map((city) => [city.id, city]));
