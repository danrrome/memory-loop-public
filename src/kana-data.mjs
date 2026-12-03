// Фактические ряды сверены с Japan Foundation MARUGOTO+, расширения — с
// таблицами 1/2 文化庁. Русские пояснения и учебные примеры — адаптация Memory Loop.
// Здесь нет сети/БД: полный состав двух колод можно проверить до импорта.
export const KANA_SOURCES = {
  hiragana: "https://a1.marugotoweb.jp/en/hiragana.php",
  katakana: "https://a1.marugotoweb.jp/en/katakana.php",
  extended: "https://www.bunka.go.jp/kokugo_nihongo/sisaku/joho/joho/kijun/naikaku/gairai/honbun01.html",
  variants: "https://www.bunka.go.jp/kokugo_nihongo/sisaku/joho/joho/kijun/naikaku/gairai/honbun02.html",
  spelling: "https://www.bunka.go.jp/kokugo_nihongo/sisaku/joho/joho/kijun/naikaku/gairai/honbun06.html",
  tofugu: "https://www.tofugu.com/japanese/learn-katakana/",
  hiraganaGuide: "https://www.tofugu.com/japanese/learn-hiragana/",
};
const JF_AUDIO = "https://a1.marugotoweb.jp/en/assets/sounds/common/";
const TOFUGU_AUDIO = "https://files.tofugu.com/articles/japanese/2014-09-03-learn-katakana/";

// Каждый элемент: знак, чтение Hepburn, имя записи в официальной таблице.
const BASIC = [
  ["あいうえお", "a i u e o"], ["かきくけこ", "ka ki ku ke ko"],
  ["さしすせそ", "sa shi su se so"], ["たちつてと", "ta chi tsu te to"],
  ["なにぬねの", "na ni nu ne no"], ["はひふへほ", "ha hi fu he ho"],
  ["まみむめも", "ma mi mu me mo"], ["やゆよ", "ya yu yo"],
  ["らりるれろ", "ra ri ru re ro"], ["わをん", "wa o n", "wa wo n"],
];
const DAKUTEN = [["がぎぐげご","ga gi gu ge go"],["ざじずぜぞ","za ji zu ze zo"],
  ["だぢづでど","da ji zu de do","da di du de do"],["ばびぶべぼ","ba bi bu be bo"]];
const HANDAKUTEN = [["ぱぴぷぺぽ","pa pi pu pe po"]];
const YOON = [["き","ky"],["ぎ","gy"],["し","sh"],["じ","j"],["ち","ch"],
  ["に","ny"],["ひ","hy"],["び","by"],["ぴ","py"],["み","my"],["り","ry"]];

// 文化庁: все дополнительные сочетания из таблиц 1 и 2, кроме ヴ (он отдельно).
const EXTENDED = [
  ["シェ","she","シェフ","shefu","шеф-повар"], ["チェ","che","チェス","chesu","шахматы"],
  ["ツァ","tsa","モーツァルト","mōtsaruto","Моцарт"], ["ツェ","tse","ツェッペリン","tsepperin","Цеппелин"],
  ["ツォ","tso","カンツォーネ","kantsōne","канцона, песня"],
  ["ティ","ti","ティー","tī","чай"], ["ファ","fa","ファイル","fairu","файл"],
  ["フィ","fi","フィルム","firumu","плёнка"], ["フェ","fe","カフェ","kafe","кафе"],
  ["フォ","fo","フォーク","fōku","вилка"], ["ジェ","je","ジェット","jetto","реактивный"],
  ["ディ","di","ディスク","disuku","диск"], ["デュ","dyu","デュエット","dyuetto","дуэт"],
  ["イェ","ye","イェール","yēru","Йель"], ["ウィ","wi","ウィーン","wīn","Вена"],
  ["ウェ","we","ウェブ","webu","веб"], ["ウォ","wo","ウォーター","wōtā","вода, в заимствовании"],
  ["クァ","kwa","クァルテット","kwarutetto","квартет; вариант написания"],
  ["クィ","kwi","クィーン","kwīn","королева; вариант написания"],
  ["クェ","kwe","クェスチョン","kwesuchon","вопрос; вариант написания"],
  ["クォ","kwo","クォーツ","kwōtsu","кварц"], ["ツィ","tsi","ティツィアーノ","titsiāno","Тициан"],
  ["トゥ","tu","トゥールーズ","tūrūzu","Тулуза"], ["グァ","gwa","グァテマラ","gwatemara","Гватемала; вариант"],
  ["ドゥ","du","ドゥバイ","dubai","Дубай; вариант"],
  ["ヴァ","va","ヴァイオリン","vaiorin","скрипка; также バイオリン"],
  ["ヴィ","vi","ヴィラ","vira","вилла"], ["ヴェ","ve","ヴェネツィア","venetsia","Венеция"],
  ["ヴォ","vo","ヴォイス","voisu","голос; также ボイス"],
  ["テュ","tyu","テューバ","tyūba","туба"], ["フュ","fyu","フュージョン","fyūjon","фьюжн"],
  ["ヴュ","vyu","ヴュー","vyū","вид; редкий вариант, чаще ビュー"],
];
const EXTRA_VARIANTS = [["スィ","si"],["ズィ","zi"],["グィ","gwi"],["グェ","gwe"],
  ["グォ","gwo"],["キェ","kye"],["ニェ","nye"],["ヒェ","hye"],["フョ","fyo"],["ヴョ","vyo"]];
const TOFUGU_RECORDED = new Set("ヴ ヴァ ヴィ ヴェ ヴォ ウィ ウェ ウォ ファ フィ フェ フォ ツァ ツィ ツェ ツォ シェ ジェ チェ トゥ ティ ドゥ ディ".split(" "));

const SOUND_TIPS = {
  a:"Короткий открытый гласный a, близкий русскому «а».",
  i:"Короткий гласный i, близкий русскому «и».",
  u:"Японский u произносится без сильного округления губ; не вытягивай их как для русского «у».",
  e:"Короткий гласный e, близкий русскому «э», без начального й.",
  o:"Короткий гласный o. Не превращай его в английское ou.",
  shi:"Чтение shi, не si. Звук мягче русского твёрдого «ш»; повторяй запись.",
  chi:"Чтение chi, не ti. Близко к мягкому «чи».",
  tsu:"Чтение tsu, не tu. Начало похоже на «ц», затем короткий японский u.",
  fu:"Чтение fu. Воздух проходит между губами; это не обычное русское «ф» с верхними зубами на губе.",
  ji:"Чтение ji. Не произноси твёрдое русское «ж»; ориентируйся на запись.",
  n:"Носовой звук n занимает отдельный ритмический такт — мору. Он меняется под влиянием соседних звуков; это не слог nu.",
};

function toKatakana(value) {
  return [...value].map((ch) => ch >= "ぁ" && ch <= "ゖ" ? String.fromCodePoint(ch.codePointAt(0)+0x60) : ch).join("");
}
function rowEntries(rows) {
  return rows.flatMap(([kana,readings,files=readings]) => [...kana].map((character,index) =>
    [character,readings.split(" ")[index],files.split(" ")[index]]));
}
function jfAudio(file) { return {url:`${JF_AUDIO}${file}.mp3`,provider:"Japan Foundation · MARUGOTO+",key:`jf-${file}`}; }
function extendedAudio(kana) {
  return TOFUGU_RECORDED.has(kana)
    ? {url:`${TOFUGU_AUDIO}${encodeURIComponent(kana)}.mp3`,provider:"Tofugu",key:`tofugu-${kana}`}
    : {text:kana};
}

export function buildKanaCurriculum() {
  const decks=[];
  for (const script of ["hiragana","katakana"]) {
    const isKatakana=script==="katakana";
    const convert=isKatakana ? toKatakana : (v)=>v;
    const notes=[];
    const add=(id,word,reading,category,explanation,audio,options={}) => notes.push({
      sourceGuid:`kana:${script}:${id}`, word, reading, category, explanation, audio,
      question:"Как это читается?", source:KANA_SOURCES[script], ...options,
    });
    for (const [rows,category] of [[BASIC,"Основные знаки"],[DAKUTEN,"Дакутэн ゛"],[HANDAKUTEN,"Хандакутэн ゜"]]) {
      for (const [kana,reading,file] of rowEntries(rows)) {
        let explanation=SOUND_TIPS[reading] || (reading.startsWith("r")
          ? `Чтение ${reading}. Японский r — короткое одиночное касание языка, не раскатистое русское «р».`
          : `Чтение ${reading}. Произнеси согласный и короткий гласный вместе, без сильного русского ударения.`);
        let extra="Ромадзи — временная опора для чтения. Старайся связывать знак непосредственно со звуком.";
        if(category!=="Основные знаки") {
          const base=kana.normalize("NFD")[0];
          extra=`${convert(base)} → ${convert(kana)}. ${category.startsWith("Ханда") ? "Маленький кружок ゜ меняет ряд h на p." : "Две маленькие черты ゛ обозначают озвончение."}`;
        }
        if(kana==="ぢ") extra+=" В современном стандартном японском читается как じ (ji), но написание выбирают по слову, например ちぢむ.";
        if(kana==="づ") extra+=" В современном стандартном японском читается как ず (zu), но написание сохраняется, например в つづく.";
        if(kana==="を") { explanation="В современном стандартном японском обычно читается o, как お. Ввод на клавиатуре — wo.";extra="В обычном тексте を — частица прямого дополнения. Не путай чтение с вводом на клавиатуре."; }
        add(`sign-${kana.codePointAt(0).toString(16)}`,convert(kana),reading,category,explanation,jfAudio(file),{extra});
      }
    }
    for(const [base,prefix] of YOON) for(const [small,vowel] of [["ゃ","a"],["ゅ","u"],["ょ","o"]]) {
      const kana=base+small;const reading=prefix+vowel;
      add(`yoon-${kana}`,convert(kana),reading,"Сочетания — ёон",`Чтение ${reading}: один слог и одна мора. Маленькая ${convert(small)} объединяется с предыдущим знаком, а не добавляет отдельный слог.`,jfAudio(reading),{extra:`${convert(base)} + ${convert(small)} = ${convert(kana)}. Большая ${convert(small.toUpperCase()).replaceAll("ャ","ヤ").replaceAll("ュ","ユ").replaceAll("ョ","ヨ").replaceAll("ゃ","や").replaceAll("ゅ","ゆ").replaceAll("ょ","よ")} читалась бы отдельно.`});
    }
    // Редкие варианты не подаются как отдельные новые звуки современного языка.
    for(const [small,reading] of [["ゃ","ja"],["ゅ","ju"],["ょ","jo"]]) {
      const kana="ぢ"+small;
      add(`rare-${kana}`,convert(kana),reading,"Редкие написания",`В стандартном произношении совпадает с ${convert("じ"+small)} (${reading}). В повседневном тексте крайне редко; не заменяй обычное написание этим вариантом.`,jfAudio(reading));
    }
    add("vu",convert("ゔ"),"vu","Редкие / заимствованные звуки","Знак u с дакутэном передаёт иностранное v. В реальной японской речи этот звук часто сближается с b; вариант зависит от слова и говорящего.",extendedAudio("ヴ"),{source:KANA_SOURCES.extended,extra:isKatakana ? "Встречается в заимствованиях; например ヴァイオリン и バイオリン — варианты написания." : "В обычных заимствованиях используется катакана ヴ; хирагана ゔ встречается редко."});
    if(isKatakana) {
      for(const [kana,reading,example,exampleReading,exampleMeaning] of EXTENDED) add(`extended-${kana}`,kana,reading,"Расширенная катакана",`Чтение ${reading}. Маленький знак изменяет звук предыдущего; не читай эту пару как два независимых полных слога.`,extendedAudio(kana),{example,exampleReading,exampleMeaning,source:KANA_SOURCES.extended,extra:kana.startsWith("ヴ") ? "Это передача иностранного v. В живой речи возможно произношение, близкое к b." : "Сочетание используется прежде всего в иностранных словах и именах. У заимствований могут быть другие принятые варианты написания."});
      for(const [kana,reading] of EXTRA_VARIANTS) add(`variant-${kana}`,kana,reading,"Редкие расширения",`Ориентировочное чтение ${reading}. Редкий способ передать иностранный звук; его конкретная реализация зависит от имени, слова и говорящего.`,{text:kana},{source:KANA_SOURCES.variants,extra:"Не относится к базовым 46 знакам. В официальных примечаниях такие специальные варианты приведены вне двух основных таблиц."});
    }
    for(const rule of readingRules(script)) add(`rule-${rule.id}`,rule.word,rule.reading,"Особые правила",rule.explanation,{text:rule.audioText||rule.example}, {...rule,source:isKatakana?KANA_SOURCES.spelling:KANA_SOURCES.hiraganaGuide,audioLabel:`Звучит пример: ${rule.audioText||rule.example}`});
    decks.push({name:`Japanese::${isKatakana ? "Katakana" : "Hiragana"}`,title:isKatakana ? "Катакана" : "Хирагана",script,dailyNewLimit:10,notes});
  }
  return {format:1,version:"2026-09-26",decks};
}

function readingRules(script) {
  const k=script==="katakana";
  const rules=[];
  const add=(id,word,reading,explanation,example,exampleReading,exampleMeaning,extra="") => rules.push({id,word,reading,explanation,example,exampleReading,exampleMeaning,extra,question:"Как здесь работает чтение?"});
  add("small-tsu",k?"ッ":"っ","пауза / удвоение согласного","Маленькая цу не читается как tsu. Перед следующим согласным задержи его начало на один такт: kitte, не kite.",k?"キット":"きって",k?"kitto":"kitte",k?"набор, комплект":"почтовая марка","Один дополнительный такт меняет слово: きて kite и きって kitte читаются по-разному.");
  for(const [small,example,reading,meaning] of [["ゃ","きゃく","kyaku","гость"],["ゅ","きゅう","kyū","девять"],["ょ","きょう","kyō","сегодня"]]) add(`small-${small}`,k?toKatakana(small):small,"маленькая ya / yu / yo",`Маленькая ${k?toKatakana(small):small} образует ёон с предыдущим знаком. Не подменяй её полноразмерной: размер влияет на чтение.`,k?toKatakana(example):example,reading,meaning);
  if(k) {
    for(const [small,example,reading,meaning] of [["ァ","ファン","fan","поклонник"],["ィ","ティー","tī","чай"],["ゥ","トゥールーズ","tūrūzu","Тулуза"],["ェ","シェフ","shefu","шеф-повар"],["ォ","フォーク","fōku","вилка"]]) add(`small-${small}`,small,"маленькая гласная","Маленькая гласная входит в расширенное сочетание с предыдущим знаком; это не ещё один самостоятельный полный слог.",example,reading,meaning);
    add("long-mark","ー","продли предыдущую гласную","Черта продлевает именно гласную перед ней на ещё один такт. Это не дефис и не отдельный фиксированный звук.","コーヒー","kōhī","кофе","В コー удлиняется o, в ヒー — i. В вертикальном письме черта тоже становится вертикальной.");
    add("shi-tsu","シ / ツ","shi / tsu","Это разные знаки, не повёрнутые варианты одного. У シ короткие штрихи расположены скорее друг под другом, у ツ — скорее рядом; сравни весь рисунок.","シーツ","shītsu","простыня");
    add("so-n","ソ / ン","so / n","У ソ и ン различается направление длинного штриха и положение короткого. ソ — слог so, ン — отдельная носовая мора.","ソファ。パン。","sofa / pan","диван / хлеб");
    add("ti-chi","ティ / チ","ti / chi","ティ передаёт ti в заимствованиях, а チ читается chi. Маленькая ィ не добавляет отдельную гласную после te.","ティー。チーズ。","tī / chīzu","чай / сыр");
    add("di-ji","ディ / ジ","di / ji","ディ и ジ — разные способы передать звук. Для новых иностранных слов бывает важно различать di и ji.","ディスク。ジム。","disuku / jimu","диск / спортзал");
    add("wi-ui","ウィ / ウイ","wi / ui","У ウィ маленькая ィ: слитное wi. У ウイ обе буквы большие: два такта u-i. В конкретных словах возможны традиционные варианты написания.","ウィーン","wīn","Вена");
    add("vu-bu","ヴ / ブ","vu / bu","ヴ показывает иностранное v, но многие японцы произносят его близко к b. Поэтому написание само по себе не обещает европейское v.","ヴァイオリン。バイオリン。","vaiorin / baiorin","два варианта слова «скрипка»");
    add("mora-n","ン","отдельный носовой такт","ン занимает собственную мору: в パン два такта, pa + n. Не добавляй к нему u, иначе получится другой набор звуков.","パン","pan","хлеб");
  } else {
    for(const [small,big] of [["ぁ","あ"],["ぃ","い"],["ぅ","う"],["ぇ","え"],["ぉ","お"]]) add(`small-${small}`,small,`маленькая ${big}`,`Это уменьшенная ${big}. В хирагане такие гласные часто передают растянутую или эмоциональную речь; в заимствованиях чаще встретишь соответствующую катакану.`,small==="ぁ"?"あぁ":small==="ぃ"?"かわいぃ":small==="ぅ"?"うぅ":small==="ぇ"?"ねぇ":"おぉ",small==="ぃ"?"kawaii":({"ぁ":"ā","ぅ":"ū","ぇ":"nē","ぉ":"ō"}[small]),"пример разговорной записи","Это не универсальная замена обычной буквы. Не переноси разговорное написание в нейтральную орфографию.");
    for(const [id,word,reading,example,romaji,meaning] of [
      ["aa","ああ","ā / aa","おかあさん","okāsan","мама"],["ii","いい","ī / ii","おにいさん","onīsan","старший брат"],
      ["uu","うう","ū / uu","くうき","kūki","воздух"],["ee","ええ","ē / ee","おねえさん","onēsan","старшая сестра"],
      ["oo","おお","ō / oo","おおきい","ōkii","большой"],
    ]) add(`long-${id}`,word,reading,"Гласная длится два такта. Долгота различает слова, поэтому не сокращай её до одной короткой гласной.",example,romaji,meaning);
    add("long-ei","えい","обычно ē; иногда e-i","Во многих словах えい произносится как долгое e. Но это не безусловное правило для любой границы слогов: сверяй произношение конкретного слова.","せんせい","sensei (обычно sensē)","учитель");
    add("long-ou","おう","обычно ō; иногда o-u","Во многих словах おう обозначает долгое o. Иногда это последовательность двух гласных: не применяй замену механически ко всем словам.","おとうさん","otōsan","папа");
    add("particle-ha","は（частица）","wa","Когда は — частица темы, читается wa, а не ha. В обычных словах знак сохраняет чтение ha.","わたしは がくせいです。","watashi wa gakusei desu","Я студент.","В приветствиях こんにちは и こんばんは тоже произносится wa.");
    add("particle-he","へ（частица）","e","Частица направления へ читается e. В словах вроде へや heya знак читается he.","にほんへ いきます。","Nihon e ikimasu","Я еду в Японию.");
    add("particle-wo","を（частица）","o","Частица прямого дополнения を в стандартном японском произносится o. На клавиатуре для неё обычно набирают wo.","みずを のみます。","mizu o nomimasu","Я пью воду.");
    add("n-before-vowel","ん + гласная","n — отдельная мора","ん не сливается с последующей гласной в na/ni/nu/ne/no. В ромадзи апостроф помогает показать границу.","きんえん","kin’en","запрет курения","Сравни: んや n’ya и にゃ nya — разное число тактов.");
    add("ji-dji","じ / ぢ","ji / ji","В современном стандартном японском эти написания обычно не различаются по произношению. Правильную букву запоминают в составе слова.","ちぢむ","chijimu","сжиматься, укорачиваться");
    add("zu-dzu","ず / づ","zu / zu","В современном стандартном японском читаются одинаково или очень близко. づ встречается, например, в повторе звука つ; выбор зависит от написания слова.","つづく","tsuzuku","продолжаться");
    add("devoicing","す / し","гласная может оглушаться","Короткие i и u между глухими согласными нередко звучат очень слабо или без голоса. Это не новая буква и не разрешение всегда вычёркивать гласную.","すきです。","suki desu","Мне нравится.");
    add("small-large-ya","きゃ / きや","kya / kiya","きゃ — одна мора. きや — две: ki + ya. Маленькую ゃ нужно различать с обычной や.","きゃく。きやく。","kyaku / kiyaku","гость / правила, соглашение");
  }
  return rules;
}
