# سباق الأساطير 3D

**الحالة:** لم يُبنَ APK بعد، ولم تُشغَّل الرسوميات ثلاثية الأبعاد مع Three.js الحقيقية.

## البناء عبر GitHub Actions
1. ارفع محتويات هذا المجلد (ومنها `.github`) إلى مستودع GitHub.
2. افتح تبويب Actions، وانتظر مهمة Build APK، ثم نزّل `LegendsRace3D-apk`.

## البناء على حاسوب (Node وJDK 17 وAndroid SDK 34 وGradle 8.9)
```sh
./fetch-three.sh
keytool -genkeypair -keystore release.jks -alias legends -keyalg RSA -keysize 2048 -validity 10000
KEYSTORE_PASS=كلمة_السر gradle -p android assembleRelease
apksigner verify --verbose android/app/build/outputs/apk/release/app-release.apk
```

## التوقيع
بدون مفتاح ثابت ينشئ GitHub مفتاحًا مؤقتًا في كل بناء، فيجب حذف النسخة القديمة قبل التثبيت (وتضيع العملات المحفوظة).
للتحديث دون حذف: أضف السرّين `KEYSTORE_B64` (ملف المفتاح بصيغة base64) و`KEYSTORE_PASS`.

يتطلب التطبيق أندرويد 8 أو أحدث، مع Android System WebView محدّث (الإصدار 89 فأعلى).
