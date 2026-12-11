GAUTAM LABOUR MANAGER — SHARED ONLINE VERSION

FILES
- Gautam_Labour_Manager.html : मालिक का ऐप
- accounts.html              : मजदूर का लॉगिन/हिसाब ऐप (मोबाइल + पासवर्ड)
- server.js                  : दोनों ऐप का साझा API सर्वर

DEPLOYMENT NOTES
1. इन तीनों फाइलों को एक ही private GitHub repository में रखें।
2. Render पर New > Web Service चुनकर repository connect करें।
3. Runtime/Language Node चुनें। Build Command खाली या `npm install`; Start Command `node server.js` रखें।
4. Environment Variables में ADMIN_TOKEN के लिए लंबा, अनुमान न लगाया जा सकने वाला secret डालें। DB_FILE को `/var/data/gautam-labour-data.json` सेट करें।
5. Render पर persistent disk जोड़ें और Mount Path `/var/data` रखें। JSON फाइल इसी disk पर रहेगी; disk के बिना restart/deploy पर डेटा मिट सकता है। Persistent disk उपलब्धता/कीमत plan पर निर्भर है।
6. Deploy पूरा होने पर Render का HTTPS URL मिलेगा, जैसे https://your-service.onrender.com ।
7. मालिक के ऐप में Cloud API URL में `https://your-service.onrender.com/api` और वही ADMIN_TOKEN डालकर Connect करें। यह token किसी मजदूर के साथ साझा न करें।
8. मजदूर ऐप इसी domain पर `/accounts.html` से खुलेगा। उदाहरण: `https://your-service.onrender.com/accounts.html`

LOGIN
- मालिक नया मजदूर जोड़ते समय मोबाइल नंबर और कम-से-कम 6 अक्षर का पासवर्ड दर्ज करे।
- मजदूर accounts.html पर अपना 10 अंकों का मोबाइल नंबर और पासवर्ड डालकर लॉगिन करे।
- पुराने मजदूरों का पासवर्ड मालिक ऐप में 'लॉगिन पासवर्ड बनाएँ / बदलें' से सेट करें।
- पासवर्ड server पर scrypt hash के रूप में सेव होता है।

IMPORTANT SAFETY / DATA
- यह अभी शुरुआती JSON-file backend है; इसे बड़े या संवेदनशील व्यावसायिक उपयोग के लिए production-ready database/security audit न समझें। नियमित backup रखें।
- GitHub repository private रखें। ADMIN_TOKEN, worker passwords, या वास्तविक मजदूरों का डेटा सार्वजनिक repository में न डालें।
- पहली बार पुराने मालिक ऐप का डेटा cloud में sync करने से पहले Export Data से backup लें।
- Render का persistent disk paid plan/वर्तमान pricing पर निर्भर है; free ephemeral filesystem पर वास्तविक मजदूरों का डेटा न रखें।
