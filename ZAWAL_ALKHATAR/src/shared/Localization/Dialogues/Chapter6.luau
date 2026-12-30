--!strict
-- الفصل السادس: الغياب
local S = require(script.Parent.Parent.DialogueScript)
local rel, flag, add = S.relation, S.flag, S.add
local FAHD, OMMY, REEM, TURKI, MAJID, HIND, SAUD =
	"فهد", "أمي نورة", "ريم", "تركي", "الرائد ماجد", "د. هند", "سعود"

return {
	ch6_reem_call = S.compile({
		main = {
			{ REEM, "فهد... أمي طاحت في المطبخ. وديناها المستوصف." },
			{ FAHD, "وش فيها؟ تتكلم؟" },
			{
				REEM,
				"تتكلم وتقول لا تعلمون فهد. تكفى تعال.",
				options = {
					{ "أنا جاي الحين", "come", { rel("reem", 4) } },
					{ "أستأذن الرائد وأجيكم", "ask", { rel("reem", 1), add("honor", 1) } },
				},
			},
		},
		come = { { REEM, "لا تسرع. بس تعال." } },
		ask = { { REEM, "طيب... لا تطوّل." } },
	}),

	ch6_majid = S.compile({
		main = {
			{ MAJID, "وصلني الخبر. وش وضع الوالدة؟" },
			{ FAHD, "بالمستوصف. يا سيدي، مناوبتي بعد ساعة." },
			{
				MAJID,
				"وأنا ما عندي أحد بمكانك الليلة. ما أبي أأمرك، أبيك تختار.",
				options = {
					{
						"أمي أول. سامحني يا سيدي",
						"mother",
						{
							flag("absence", "mother"),
							rel("mother", 10, "ترك كل شي وجاها"),
							rel("reem", 6),
							rel("majid", 1),
						},
					},
					{
						"أكمل المناوبة، وأروح لها بعدها",
						"shift",
						{
							flag("absence", "shift"),
							rel("majid", 6, "كمّل مناوبته وأمه بالمستوصف"),
							rel("mother", -4),
							rel("reem", -6),
							add("honor", 1),
						},
					},
					{
						"تركي، تمسك مكاني ساعتين؟",
						"turki",
						{ flag("absence", "turki"), rel("turki", 4, "مسك مكانه"), rel("mother", 5) },
						{ relation = { "turki", 62 } },
					},
				},
			},
		},
		mother = { { MAJID, "هذا مهوب شي ينعتذر منه. رح." } },
		shift = { { MAJID, "طيب. بخليهم يطمنونك كل ساعة." } },
		turki = {
			{ TURKI, "من يوم ما سمعت وأنا لابس. رح لأمك، اللوحة عندي." },
		},
	}),

	ch6_mother = S.compile({
		main = {
			{ OMMY, "قلت لهم لا يعلمونك..." },
			{
				FAHD,
				"يمّه، وعدتيني ما نشيل الهم لحالنا.",
				when = { flag = "shared_burden" },
			},
			{ HIND, "إرهاق وضغط. كانت تسهر كل ليلة تنتظر صوت سيارتك." },
			{
				OMMY,
				"الدكتورة تبالغ.",
				options = {
					{
						"بكلمك كل ليلة قبل ما أنام",
						"call",
						{ flag("nightly_calls"), rel("mother", 7, "وعدها يتصل كل ليلة") },
					},
					{ "أنا آسف يمّه", "sorry", { rel("mother", 5, "اعتذر لها") } },
				},
			},
		},
		call = { { OMMY, "أجل بنام مرتاحة. وأنت كُل زين." } },
		sorry = { { OMMY, "لا تعتذر على شي تفتخر فيه أمك." } },
	}),

	ch6_mother_late = S.compile({
		main = {
			{ REEM, "توك تجي؟ الساعة كم؟" },
			{ OMMY, "ريم، خليه. تعال يا وليدي." },
			{ FAHD, "كنت أبي أجي من أول." },
			{
				OMMY,
				"أدري. عشت مع أبوك عشرين سنة، وأعرف وجه اللي وده يكون بمكانين.",
				options = {
					{
						"المرة الجاية بكون هنا",
						"promise",
						{ rel("mother", 5), rel("reem", 3), flag("nightly_calls") },
					},
					{
						"سامحيني يا ريم",
						"reem",
						{ rel("reem", 8, "اعتذر لها قدام أمها") },
					},
				},
			},
		},
		promise = { { OMMY, "الله يجمعنا دايم." } },
		reem = { { REEM, "سامحتك. بس اقعد شوي." } },
	}),

	ch6_turki = S.compile({
		main = {
			{ TURKI, "وش أخبار أم فهد؟" },
			{ FAHD, "أحسن. رجعت البيت وتأمر علينا كلنا." },
			{
				TURKI,
				"الحمد لله. فهد... أنا قدمت على نقل. أمي بالشمال، وهي بعد كبرت.",
			},
			{ FAHD, "متى؟" },
			{
				TURKI,
				"بعد آخر الشهر. بس قلت لازم تسمعها مني أنا.",
				options = {
					{
						"أمك أولى. وأنا أزورك هناك",
						"bless",
						{
							flag("turki_leaves"),
							rel("turki", 10, "بارك له النقل"),
							add("honor", 1),
						},
					},
					{
						"لا تخليني لحالي هنا",
						"stay",
						{ flag("turki_stays"), rel("turki", 5, "طلب منه يبقى") },
					},
				},
			},
		},
		bless = { { TURKI, "ما عمري شفت أخ يقولها كذا. بتوحشني يا فهد." } },
		stay = { { TURKI, "...خلني أشوف. يمكن أجيبها هنا بدال ما أروح." } },
	}),

	ch6_saud = S.compile({
		main = {
			{
				SAUD,
				"فهد، شفت شي غريب بالسجل. نفس نمط الموجة اللي جت ليلة أبوك.",
			},
			{ FAHD, "متأكد؟" },
			{
				SAUD,
				"راجعتها ثلاث مرات. وهالمرة أكبر. بلّغت الرائد... كتابيًا.",
				when = { flag = "saud_truth", is = "together" },
				effects = { rel("saud", 4, "صار يسجل كل شي") },
			},
			{
				SAUD,
				"راجعتها ثلاث مرات. وهالمرة أكبر. كل القطع مسجلة عندي.",
				when = { ["not"] = { flag = "saud_truth", is = "together" } },
			},
			{ FAHD, "أجل نستعد." },
		},
	}),
}
