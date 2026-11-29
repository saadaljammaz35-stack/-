"""Bilingual (Arabic / English) catalogue for every evidence, reason, action
and limitation code the engines can emit. Front-ends receive codes and render
these strings; scripts/export_messages.py writes this catalogue to
packages/localization/engine-messages.json so web and mobile share it.
"""

from __future__ import annotations

from typing import Any

M: dict[str, dict[str, str]] = {
    # ── Language Shield ──────────────────────────────────────────────────
    "language.urgency": {
        "ar": "ضغط واستعجال: الرسالة تدفعك إلى التصرف فورًا دون تفكير أو تحقق.",
        "en": "Urgency pressure: the message pushes you to act immediately, without time to verify.",
    },
    "language.money_transfer_request": {
        "ar": "طلب تحويل مالي أو دفع مبلغ.",
        "en": "A request to transfer or pay money.",
    },
    "language.otp_request": {
        "ar": "طلب رمز تحقق (OTP). الجهات الموثوقة لا تطلب منك رمز التحقق أبدًا.",
        "en": "A request for a one-time verification code (OTP). Legitimate organisations never ask for it.",
    },
    "language.credential_request": {
        "ar": "طلب كلمة مرور أو رقم سري أو بيانات بطاقة.",
        "en": "A request for a password, PIN or card details.",
    },
    "language.account_threat": {
        "ar": "تهديد بإيقاف الحساب أو تجميده أو حظره.",
        "en": "A threat to suspend, freeze or block an account.",
    },
    "language.authority_impersonation": {
        "ar": "ادعاء تمثيل بنك أو جهة حكومية أو شركة خدمات.",
        "en": "A claim to represent a bank, government body or service company.",
    },
    "language.personal_info_request": {
        "ar": "طلب معلومات شخصية حساسة (رقم الهوية، الحساب، العنوان...).",
        "en": "A request for sensitive personal information (ID number, account, address...).",
    },
    "language.secrecy_isolation": {
        "ar": "محاولة منعك من التحقق أو من إخبار أحد (لا تتصل بالبنك، لا تخبر أحدًا).",
        "en": "An attempt to stop you from verifying or telling anyone (don't call the bank, keep it secret).",
    },
    "language.prize_lure": {
        "ar": "إغراء بجائزة أو استرداد مالي أو مكافأة غير متوقعة.",
        "en": "A lure: an unexpected prize, refund or reward.",
    },
    "language.emergency_claim": {
        "ar": "ادعاء حالة طارئة (حادث، مستشفى، احتجاز) لإثارة الخوف.",
        "en": "An emergency claim (accident, hospital, detention) designed to create fear.",
    },
    "language.link_lure": {
        "ar": "دعوة للضغط على رابط أو تحديث البيانات عبر رابط.",
        "en": "An invitation to click a link or update details through a link.",
    },
    "language.new_number_claim": {
        "ar": "ادعاء تغيير الرقم أو طلب نقل المحادثة إلى قناة أخرى.",
        "en": "A claim of a new phone number, or a request to move to another channel.",
    },
    "language.remote_access_request": {
        "ar": "طلب تثبيت تطبيق تحكم عن بُعد أو مشاركة الشاشة.",
        "en": "A request to install a remote-control app or share your screen.",
    },
    "language.unusual_payment": {
        "ar": "طلب دفع بوسيلة يصعب استردادها (بطاقات هدايا، عملات رقمية).",
        "en": "A request to pay with hard-to-recover methods (gift cards, crypto).",
    },
    "language.investment_lure": {
        "ar": "وعود استثمارية غير واقعية (أرباح مضمونة، مضاعفة المال، عائد يومي ثابت).",
        "en": "Unrealistic investment promises (guaranteed profit, doubling money, fixed daily returns).",
    },
    "language.combo_institution_otp": {
        "ar": "تناقض: جهة تدّعي أنها رسمية وتطلب رمز التحقق. هذا نمط احتيال معروف.",
        "en": "Contradiction: a self-declared official organisation asking for a verification code — a known fraud pattern.",
    },
    "language.combo_family_impersonation": {
        "ar": "نمط انتحال قريب: رقم جديد مع طلب مال عاجل.",
        "en": "Relative-impersonation pattern: a new number combined with an urgent money request.",
    },
    "language.combo_pressure_payment": {
        "ar": "اجتماع الضغط الزمني مع طلب مالي.",
        "en": "Time pressure combined with a payment request.",
    },
    "language.combo_lure_link": {
        "ar": "إغراء بجائزة أو استرداد مقرون بطلب الضغط على رابط أو دفع رسوم: نمط تصيد شائع.",
        "en": "A prize or refund lure combined with a link or fee request: a common smishing script.",
    },
    "language.protective_notice": {
        "ar": "عبارة توعوية (مثل: لا تشارك الرمز مع أحد). هذا مؤشر طمأنة جزئي فقط.",
        "en": "A protective notice (e.g. 'never share this code'). Only a partial reassurance signal.",
    },
    "language.nli_intent": {
        "ar": "النموذج اللغوي يرجّح وجود نية: {label}.",
        "en": "The language model indicates the intent: {label}.",
    },
    "language.text_too_short": {
        "ar": "النص قصير جدًا لتحليل موثوق.",
        "en": "The text is too short for a reliable analysis.",
    },
    "language.unsupported_language": {
        "ar": "لغة النص غير مدعومة بالكامل (العربية والإنجليزية مدعومتان).",
        "en": "The text language is not fully supported (Arabic and English are).",
    },
    # ── Link Shield ──────────────────────────────────────────────────────
    "link.punycode": {
        "ar": "النطاق مكتوب بترميز Punycode ويظهر بحروف قد تخدع العين: {display}.",
        "en": "The domain uses Punycode and renders with characters that can deceive: {display}.",
    },
    "link.mixed_script": {
        "ar": "النطاق يخلط حروفًا من أبجديات مختلفة (مثل اللاتينية والسيريلية).",
        "en": "The domain mixes characters from different scripts (e.g. Latin and Cyrillic).",
    },
    "link.homoglyph_brand": {
        "ar": "النطاق يشبه بصريًا نطاق {brand} لكنه ليس هو.",
        "en": "The domain visually imitates {brand} but is not its domain.",
    },
    "link.typosquat_brand": {
        "ar": "النطاق قريب جدًا في كتابته من نطاق {brand} (خطأ إملائي متعمد محتمل).",
        "en": "The domain is a near-misspelling of {brand} (possible typosquatting).",
    },
    "link.brand_in_subdomain": {
        "ar": "اسم {brand} موجود في جزء فرعي من الرابط بينما النطاق الحقيقي هو {domain}.",
        "en": "'{brand}' appears in a subdomain, but the real domain is {domain}.",
    },
    "link.brand_in_path": {
        "ar": "اسم {brand} موجود في مسار الرابط وليس في نطاقه الحقيقي.",
        "en": "'{brand}' appears in the link path, not in its real domain.",
    },
    "link.fake_government": {
        "ar": "الرابط يوحي بجهة حكومية لكنه ليس ضمن النطاق الحكومي ‎.gov.sa.",
        "en": "The link suggests a government body but is not under .gov.sa.",
    },
    "link.credentials_in_url": {
        "ar": "الرابط يحتوي بيانات دخول أو رمز @ يخفي الوجهة الحقيقية.",
        "en": "The link embeds credentials or an '@' that hides the real destination.",
    },
    "link.ip_host": {
        "ar": "الرابط يستخدم عنوان IP مباشرة بدل اسم نطاق.",
        "en": "The link uses a raw IP address instead of a domain name.",
    },
    "link.nonstandard_port": {"ar": "الرابط يستخدم منفذًا غير معتاد.", "en": "The link uses an unusual port."},
    "link.shortener": {
        "ar": "رابط مختصر يخفي الوجهة الحقيقية.",
        "en": "A shortened link that hides its real destination.",
    },
    "link.excessive_subdomains": {
        "ar": "عدد كبير غير معتاد من النطاقات الفرعية.",
        "en": "An unusually deep chain of subdomains.",
    },
    "link.suspicious_tld": {
        "ar": "امتداد النطاق ({tld}) يُستغل كثيرًا في التصيد حسب تقارير عامة. مؤشر ضعيف وحده.",
        "en": "The top-level domain ({tld}) is frequently abused for phishing per public reports. Weak on its own.",
    },
    "link.insecure_scheme": {
        "ar": "الرابط غير مشفر (http).",
        "en": "The link is not encrypted (http).",
    },
    "link.dangerous_scheme": {
        "ar": "نوع رابط خطير ({scheme}) يمكنه تنفيذ محتوى.",
        "en": "A dangerous link scheme ({scheme}) that can execute content.",
    },
    "link.long_url": {"ar": "الرابط طويل بشكل غير معتاد.", "en": "The link is unusually long."},
    "link.many_hyphens": {
        "ar": "النطاق يحتوي شرطات كثيرة، وهو نمط شائع في نطاقات التصيد.",
        "en": "The domain contains many hyphens, a common phishing pattern.",
    },
    "link.bait_words_in_domain": {
        "ar": "اسم النطاق نفسه مركّب من كلمات استدراج ({words}) — صاحب الموقع اختار اسمًا يوحي بالأمان أو بالتحقق.",
        "en": "The domain name itself is built from lure words ({words}) — chosen to look like a security or verification page.",
    },
    "link.phishing_pattern": {
        "ar": "نمط تصيّد معروف: نطاق مشبوه أو مُستدرِج مع صفحة دخول أو تحقق. لا تُدخل أي بيانات.",
        "en": "Known phishing shape: a suspicious or lure domain combined with a login or verification page. Enter no data.",
    },
    "link.login_keywords": {
        "ar": "الرابط يحتوي كلمات مثل تسجيل الدخول أو التحقق أو التحديث.",
        "en": "The link contains words such as login, verify or update.",
    },
    "link.reputation_listed": {
        "ar": "مزود السمعة ({provider}) أدرج هذا الرابط ضمن التهديدات.",
        "en": "Reputation provider ({provider}) lists this link as a threat.",
    },
    "link.reputation_not_listed": {
        "ar": "مزود السمعة ({provider}) لم يُدرج الرابط. عدم الإدراج لا يعني الأمان.",
        "en": "Reputation provider ({provider}) does not list this link. Not being listed does not mean safe.",
    },
    "link.reputation_not_configured": {
        "ar": "فحص السمعة الخارجي غير مفعّل في هذه النسخة؛ النتيجة مبنية على التحليل الساكن فقط.",
        "en": "External reputation checks are not configured; the result is based on static analysis only.",
    },
    "link.redirect_chain": {
        "ar": "الرابط يعيد التوجيه {count} مرة قبل الوجهة النهائية.",
        "en": "The link redirects {count} time(s) before its final destination.",
    },
    "link.fetch_blocked": {
        "ar": "تم منع الوصول للرابط لأنه يشير إلى شبكة داخلية أو عنوان محظور.",
        "en": "Fetching was blocked: the link points to an internal network or a forbidden address.",
    },
    "link.https_not_proof": {
        "ar": "وجود HTTPS (القفل) لا يعني أن الموقع آمن؛ مواقع التصيد تستخدمه أيضًا.",
        "en": "HTTPS (the padlock) does not mean a site is safe; phishing sites use it too.",
    },
    "link.official_domain_match": {
        "ar": "النطاق يطابق نطاقًا رسميًا معروفًا لـ {brand}. هذا لا يضمن سلامة الصفحة المحددة.",
        "en": "The domain matches a known official domain of {brand}. This does not guarantee the specific page is safe.",
    },
    "link.domain_young": {
        "ar": "النطاق مسجل حديثًا ({days} يومًا).",
        "en": "The domain was registered recently ({days} days ago).",
    },
    # ── Voice Intelligence ───────────────────────────────────────────────
    "voice.synthetic_segment": {
        "ar": "مقطع صوتي يحمل مؤشرات توليد اصطناعي ({start}–{end} ث).",
        "en": "An audio segment shows synthetic-speech indicators ({start}–{end}s).",
    },
    "voice.synthetic_overall": {
        "ar": "نماذج كشف التزييف الصوتي تُظهر مؤشرات توليد اصطناعي عبر معظم التسجيل.",
        "en": "Voice deepfake models show synthetic-speech indicators across most of the recording.",
    },
    "voice.score_unstable": {
        "ar": "نتائج الكشف تتذبذب كثيرًا بين أجزاء التسجيل؛ قد يكون التسجيل مركبًا أو منخفض الجودة.",
        "en": "Detection scores vary strongly across the recording; it may be spliced or low quality.",
    },
    "voice.models_disagree": {
        "ar": "نماذج كشف التزييف الصوتي غير متفقة فيما بينها، ما يزيد عدم اليقين.",
        "en": "The voice deepfake models disagree with each other, which increases uncertainty.",
    },
    "voice.transcript_analyzed": {
        "ar": "تم تحويل الكلام إلى نص وتحليله لغويًا.",
        "en": "Speech was transcribed and the transcript was analysed for fraud indicators.",
    },
    "quality.short_speech": {
        "ar": "مدة الكلام قصيرة ({seconds} ث)، والنتيجة أقل موثوقية.",
        "en": "Only {seconds}s of speech; the result is less reliable.",
    },
    "quality.no_speech": {"ar": "لم يُكتشف كلام في التسجيل.", "en": "No speech was detected in the recording."},
    "quality.low_snr": {
        "ar": "ضوضاء مرتفعة (نسبة الإشارة إلى الضوضاء {snr} ديسيبل تقريبًا).",
        "en": "High background noise (signal-to-noise ratio about {snr} dB).",
    },
    "quality.clipping": {"ar": "تشوه بسبب ارتفاع مستوى الصوت (قص).", "en": "Distortion from clipping."},
    "quality.narrowband": {
        "ar": "تسجيل ضيق النطاق (مثل مكالمة هاتفية)؛ معظم النماذج دُرّبت على صوت عالي الجودة.",
        "en": "Narrowband audio (phone-like); most models were trained on wideband audio.",
    },
    "quality.low_bitrate": {
        "ar": "ضغط رقمي شديد قد يخفي مؤشرات التزييف أو يصنع مؤشرات زائفة.",
        "en": "Heavy compression can hide deepfake artefacts or create false ones.",
    },
    "quality.low_resolution": {"ar": "دقة منخفضة تقلل موثوقية التحليل.", "en": "Low resolution reduces reliability."},
    # ── Vision / Image ───────────────────────────────────────────────────
    "vision.face_manipulation_frame": {
        "ar": "إطار عند {time} ث يحمل مؤشرات تلاعب بالوجه.",
        "en": "The frame at {time}s shows face-manipulation indicators.",
    },
    "vision.synthetic_frame": {
        "ar": "إطار عند {time} ث يحمل مؤشرات صورة مولدة بالذكاء الاصطناعي.",
        "en": "The frame at {time}s shows AI-generation indicators.",
    },
    "vision.no_faces": {
        "ar": "لم تُكتشف وجوه واضحة؛ لم يُطبق تحليل التلاعب بالوجه.",
        "en": "No clear faces were detected; face-manipulation analysis was not applied.",
    },
    "vision.temporal_instability": {
        "ar": "نتائج الإطارات غير مستقرة زمنيًا (تقفز بين إطارات متقاربة).",
        "en": "Frame-level scores are temporally unstable (jumping between nearby frames).",
    },
    "vision.lipsync_unavailable": {
        "ar": "تحليل تطابق حركة الشفاه مع الصوت غير متوفر في هذه النسخة.",
        "en": "Lip-sync consistency analysis is not available in this build.",
    },
    "image.synthetic": {
        "ar": "الصورة تحمل مؤشرات توليد بالذكاء الاصطناعي.",
        "en": "The image shows AI-generation indicators.",
    },
    "image.region_inconsistency": {
        "ar": "نتيجة الكاشف تختلف بشكل كبير بين مناطق الصورة؛ قد يشير ذلك إلى تعديل موضعي.",
        "en": "Detector scores differ strongly between image regions, which can indicate a local edit.",
    },
    "image.face_manipulation": {
        "ar": "وجه في الصورة يحمل مؤشرات تلاعب.",
        "en": "A face in the image shows manipulation indicators.",
    },
    "image.generator_metadata": {
        "ar": "البيانات الوصفية تذكر أداة توليد: {tool}.",
        "en": "Metadata names a generation tool: {tool}.",
    },
    "image.editing_software": {
        "ar": "البيانات الوصفية تذكر برنامج تحرير ({tool}). التحرير وحده ليس دليل احتيال.",
        "en": "Metadata names editing software ({tool}). Editing alone is not evidence of fraud.",
    },
    "image.metadata_absent": {
        "ar": "لا توجد بيانات وصفية. غياب البيانات الوصفية أمر شائع وليس دليلًا على التزييف.",
        "en": "No metadata present. Missing metadata is common and is not evidence of manipulation.",
    },
    "image.recompressed": {
        "ar": "الصورة مضغوطة بجودة منخفضة (تقديريًا {quality})، ما يقلل موثوقية الكشف.",
        "en": "The image is heavily compressed (estimated quality {quality}), reducing detection reliability.",
    },
    # ── Provenance ───────────────────────────────────────────────────────
    "provenance.verified": {
        "ar": "بيانات مصدر (C2PA) موجودة وتواقيعها صالحة وموثوقة.",
        "en": "Content Credentials (C2PA) are present, valid and from a trusted signer.",
    },
    "provenance.present_untrusted": {
        "ar": "بيانات مصدر (C2PA) موجودة وسليمة البنية، لكن الجهة الموقِّعة غير موثوقة لدينا.",
        "en": "Content Credentials (C2PA) are present and well-formed, but the signer is not trusted here.",
    },
    "provenance.invalid": {
        "ar": "بيانات المصدر (C2PA) تالفة أو غير متسقة مع الملف؛ قد يكون الملف عُدّل بعد التوقيع.",
        "en": "Content Credentials (C2PA) are invalid or inconsistent with the file; it may have been altered after signing.",
    },
    "provenance.absent": {
        "ar": "لا توجد بيانات مصدر (C2PA). هذا هو الوضع الطبيعي لمعظم الملفات وليس دليلًا على التزييف.",
        "en": "No Content Credentials (C2PA). This is normal for most files and is not evidence of manipulation.",
    },
    "provenance.unavailable": {
        "ar": "تعذر فحص بيانات المصدر لهذا النوع من الملفات.",
        "en": "Provenance could not be checked for this file type.",
    },
    "provenance.ai_declared": {
        "ar": "بيانات المصدر تصرّح بأن المحتوى مولّد بالذكاء الاصطناعي.",
        "en": "The Content Credentials declare the content as AI-generated.",
    },
    # ── Fusion reasons ───────────────────────────────────────────────────
    "fusion.fraud_intent": {
        "ar": "مؤشرات نية احتيالية في المحتوى.",
        "en": "Indicators of fraudulent intent in the content.",
    },
    "fusion.synthetic_media": {
        "ar": "مؤشرات على أن الوسائط (صوت/صورة/فيديو) مولدة أو متلاعب بها.",
        "en": "Indicators that the media (audio/image/video) is synthetic or manipulated.",
    },
    "fusion.identity_denied": {
        "ar": "الشخص الموثوق نفى عبر قناته المسجلة أنه أرسل هذا الطلب.",
        "en": "Your trusted contact denied, on their registered channel, that they sent this request.",
    },
    "fusion.identity_confirmed": {
        "ar": "الشخص الموثوق أكد الطلب عبر قناته المسجلة. هذا لا يضمن سلامة العملية المالية.",
        "en": "Your trusted contact confirmed the request on their registered channel. This does not guarantee the transaction is safe.",
    },
    "fusion.challenge_failed": {
        "ar": "المتصل لم يتمكن من ذكر رمز التحقق الظاهر على جهاز الشخص الموثوق.",
        "en": "The caller could not state the code shown on your trusted contact's device.",
    },
    "fusion.challenge_passed": {
        "ar": "المتصل ذكر الرمز الظاهر على جهاز الشخص الموثوق.",
        "en": "The caller stated the code shown on your trusted contact's device.",
    },
    "fusion.insufficient_evidence": {
        "ar": "الأدلة المتاحة غير كافية لإصدار حكم.",
        "en": "The available evidence is not sufficient for a decision.",
    },
    "fusion.conflicting_evidence": {
        "ar": "الأدلة متعارضة، لذلك يمتنع المحرك عن تصنيف حاسم.",
        "en": "The evidence conflicts, so the engine abstains from a decisive classification.",
    },
    "fusion.missing_analyses": {
        "ar": "بعض التحليلات لم تكن متاحة؛ التحليل غير المتاح لا يُعامل كنتيجة آمنة.",
        "en": "Some analyses were unavailable; an unavailable analysis is never treated as a safe result.",
    },
    # ── Recommended actions ──────────────────────────────────────────────
    "action.verify_independently": {
        "ar": "تحقق بنفسك عبر رقم أو قناة تعرفها مسبقًا، وليس عبر الرقم أو الرابط الموجود في الرسالة.",
        "en": "Verify through a number or channel you already know — not the one in the message.",
    },
    "action.use_trust_circle": {
        "ar": "استخدم دائرة الثقة لتطلب تأكيدًا من الشخص المعني عبر قناته المسجلة.",
        "en": "Use Trust Circle to ask the person to confirm on their registered channel.",
    },
    "action.never_share_otp": {
        "ar": "لا تشارك رمز التحقق أو كلمة المرور مع أي أحد.",
        "en": "Never share a verification code or password with anyone.",
    },
    "action.do_not_transfer": {
        "ar": "لا تحوّل أي مبلغ قبل التحقق المستقل.",
        "en": "Do not transfer any money before independent verification.",
    },
    "action.contact_bank": {
        "ar": "تواصل مع بنكك عبر رقمه الرسمي المدوّن على بطاقتك أو تطبيقه الرسمي.",
        "en": "Contact your bank through the official number on your card or its official app.",
    },
    "action.do_not_click": {"ar": "لا تفتح الرابط.", "en": "Do not open the link."},
    "action.report": {
        "ar": "أبلغ بنكك فورًا إذا شاركت بيانات، ويمكنك الإبلاغ عبر القنوات الرسمية مثل تطبيق «كلنا أمن».",
        "en": "Tell your bank immediately if you shared details; you can also report through official channels such as the Kollona Amn app.",
    },
    "action.keep_evidence": {
        "ar": "احتفظ بالرسائل والتسجيلات كدليل.",
        "en": "Keep the messages and recordings as evidence.",
    },
    "action.low_risk_note": {
        "ar": "انخفاض الخطر ليس ضمانًا؛ استمر في الحذر مع أي طلب مالي.",
        "en": "Low risk is not a guarantee; stay careful with any financial request.",
    },
    "action.provide_more": {
        "ar": "أضف مزيدًا من الأدلة (تسجيل أطول، نص الرسالة، الرابط) لتحسين التحليل.",
        "en": "Add more evidence (a longer recording, the message text, the link) to improve the analysis.",
    },
    # ── Limitations ──────────────────────────────────────────────────────
    "limit.not_identity_proof": {
        "ar": "التحليل لا يستطيع إثبات هوية شخص من المحتوى وحده.",
        "en": "This analysis cannot prove a person's identity from content alone.",
    },
    "limit.uncalibrated": {
        "ar": "المؤشرات ليست احتمالات معايرة؛ هي درجات مساعدة لاتخاذ القرار.",
        "en": "Indicators are not calibrated probabilities; they are decision-support scores.",
    },
    "limit.authenticity_vs_fraud": {
        "ar": "كون الصوت اصطناعيًا وكون المحادثة احتيالية أمران مختلفان يُقاسان بشكل منفصل.",
        "en": "Synthetic media and fraudulent intent are different questions and are measured separately.",
    },
    "limit.dialect_coverage": {
        "ar": "تغطية اللهجات المحلية محدودة وقد تؤثر على دقة تحويل الكلام وتحليل النص.",
        "en": "Coverage of local dialects is limited and can affect transcription and text analysis.",
    },
    "limit.static_link_only": {
        "ar": "تم تحليل بنية الرابط فقط دون زيارة الصفحة.",
        "en": "Only the link structure was analysed; the page itself was not visited.",
    },
    "limit.new_generators": {
        "ar": "أدوات التزييف الجديدة قد لا تكتشفها النماذج الحالية.",
        "en": "New generation tools may evade the current models.",
    },
}

DEFAULT = {"ar": "مؤشر: {code}", "en": "Indicator: {code}"}


def render(code: str, lang: str = "en", **params: Any) -> str:
    template = M.get(code, DEFAULT).get(lang) or M.get(code, DEFAULT)["en"]
    try:
        return template.format(code=code, **params)
    except (KeyError, IndexError, ValueError):
        return template


def both(code: str, **params: Any) -> dict[str, str]:
    return {"ar": render(code, "ar", **params), "en": render(code, "en", **params)}
