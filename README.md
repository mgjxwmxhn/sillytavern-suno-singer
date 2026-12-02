# Suno Singer for SillyTavern

璁╅厭棣嗛噷鐨勮鑹插崱鐪熸"鍞卞嚭鏉?锛氭ā鍨嬭嚜宸卞啓璇嶅畾鏇查锛屾彃浠惰皟鐢?Suno 鐢熸垚闊抽骞跺湪鐣岄潰鎾斁銆?
- 鐗堟湰锛?.4.0
- 閫傞厤锛歋illyTavern 1.19.x锛坮elease 鍒嗘敮锛?- 鍚庣锛氫换鎰忓吋瀹?[gcui-art/suno-api](https://github.com/gcui-art/suno-api) 鎺ュ彛鐨勬湇鍔★紙榛樿 `http://127.0.0.1:3000`锛?
## 鍔熻兘

- 鍙充晶鎶藉眽 GUI锛氬垱浣?/ 鏇插簱 / 璁剧疆涓夐〉
- 涓変釜鍏ュ彛锛氬彲鎷栧姩鎮诞鐞冦€佽緭鍏ユ宸︿晶 馃幍銆侀瓟娉曟鑿滃崟銆屽啓姝屻€?- 鏇查鑳跺泭銆侀殢鏈烘瓕鍚嶃€佹瓕璇嶆銆佺函闊充箰銆佹帓闄ら鏍硷紙`negative_tags`锛?- 銆屾寜鍓ф儏鍐欍€嶏細璇诲彇鏈€杩?N 妤煎墽鎯咃紝鐢ㄤ富妯″瀷鎴栫嫭绔?OpenAI 鍏煎 API 鍐欒瘝
- 銆屽厛鍘嬬缉鍓ф儏鍐嶅啓銆嶏細闀胯亰澶╃渷 token
- 鍑芥暟宸ュ叿 `compose_song`锛氭敮鎸?tool calling 鐨勬ā鍨嬪彲鑷繁鍐冲畾鍐欐瓕
- `song###...###` 姝屽潡 / `<song>` 鏍囩锛氫笉鏀寔宸ュ叿鐨勬ā鍨嬩篃鑳借Е鍙戯紝鎻掍欢浼氳嚜鍔ㄤ粠娑堟伅閲岀Щ闄?- 鏇插簱锛氭悳绱€佹挱鏀俱€佷笅杞姐€佸鍒堕摼鎺ャ€佸垹闄ゃ€佸鍑?瀵煎叆 JSON
- 鍐欐瓕鎻愮ず璇嶅彲缂栬緫锛涙棫鐗堟ā鏉胯嚜鍔ㄨ縼绉?
## 瀹夎

鏂瑰紡涓€锛堟帹鑽愶級锛氶厭棣?鈫?鎵╁睍 鈫?Install extension 鈫?濉粨搴撳湴鍧€

```
https://github.com/mgjxwmxhn/sillytavern-suno-singer
```

鏂瑰紡浜岋細鎵嬪姩澶嶅埗鏁翠釜鏂囦欢澶瑰埌

```
SillyTavern/public/scripts/extensions/third-party/suno-singer/
```

鍒锋柊閰掗椤甸潰銆?
## 閰嶇疆

1. 璧?Suno 鍚庣锛堢ず渚嬶級锛?
```bash
git clone https://github.com/gcui-art/suno-api
cd suno-api
npm install
# .env:
# SUNO_COOKIE=...
# TWOCAPTCHA_KEY=...
# BROWSER=chromium
# BROWSER_HEADLESS=true
npm run dev
```

2. 鎻掍欢璁剧疆 鈫?API 鍦板潃濉?`http://127.0.0.1:3000`锛孉PI Key 鍙暀绌猴紙鍙湁浣犲湪鍙嶄唬涓婂姞浜嗛壌鏉冩墠闇€瑕佸～锛夈€?3. 鐐广€屾祴璇?Suno銆嶏紝鐪嬪埌 `credits_left` 鍗虫垚鍔熴€?4. 妯″瀷渚у紑鍚?function calling锛涜鑹插崱/涓栫晫涔﹂噷鎻愮ず銆岄渶瑕佸敱姝屾椂璋冪敤 compose_song銆嶃€?
## 涓栫晫涔︼紙涓嶅湪鏈粨搴撳唴锛?
浠撳簱鍙寘鍚彃浠舵湰浣撱€備笘鐣屼功鐢辨彃浠剁敓鎴愶紝閬垮厤瀵煎叆鎵╁睍鏃朵竴璧疯 clone锛?
- 璁剧疆 鈫?銆屽鍑轰富涓栫晫涔︺€嶏細涓诲崗璁€佸啓姝屾墜鍐屻€佷笓涓氳瘝姹囪〃銆佹瓕璇嶆墜鍐?- 璁剧疆 鈫?銆屽鍑?10 鏈洸椋庝功銆嶏細娴佽 City Pop銆佸彜椋庡浗椋庛€佹皯璋ｃ€佹憞婊氥€佺數瀛愩€佽鍞便€佺埖澹?R&B銆佹偛浼ら挗鐞淬€佺寮﹀彶璇椼€佺璋?
瀵煎嚭鍚庡湪閰掗銆屼笘鐣屼功 鈫?瀵煎叆銆嶅垎鍒鍏ワ紝鍐嶇粦瀹氬埌瑙掕壊鎴栬涓哄叏灞€銆?
## 浣跨敤

- GUI锛氱偣鎮诞鐞?鈫?濉洸椋?姝岃瘝 鈫?鐢熸垚
- 鎸夊墽鎯咃細鍒涗綔椤点€屾寜鍓ф儏鍐欍€?銆屾寜鍓ф儏鐩存帴鐢熸垚銆?- 鍛戒护锛歚/sing style="city pop" lyrics="..."`銆乣/sing scene=true`銆乣/sing-panel`
- 妯″瀷鑷姩锛歚compose_song` 宸ュ叿锛屾垨娑堟伅閲岃緭鍑?`song###` 鍧?
## 鍏嶈矗澹版槑

鏈」鐩槸绗笁鏂归潪瀹樻柟宸ュ叿锛孲uno 瀹樻柟鏈彁渚涘叕寮€ API銆備娇鐢?cookie 閫嗗悜鏂规鍙兘杩濆弽 Suno 鏈嶅姟鏉℃骞跺鑷村皝鍙凤紝璇蜂娇鐢ㄥ皬鍙峰苟鑷鎵挎媴椋庨櫓銆傝鍕垮皢 Cookie銆丄PI Key 鎻愪氦鍒版湰浠撳簱鎴栧叕寮€鍒嗕韩銆?
## License

MIT
