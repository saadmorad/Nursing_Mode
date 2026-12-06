/* Service worker بسيط: بيخلّي الموقع قابل للتثبيت كتطبيق، ومبيخزّنش أي بيانات (عشان البيانات تفضل محدّثة وآمنة) */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
