import { useEffect, useState } from "react";
import { api } from "./api";

export type QuoteItem = { text: string; author: string };

/** Motivational quotes from physicists, mathematicians and Russian writers — fallback when /api/quotes is empty or unreachable. */
export const QUOTES: QuoteItem[] = [
  // Physicists and mathematicians
  { text: "Важно не переставать задавать вопросы. Любопытство существует не просто так.", author: "Альберт Эйнштейн" },
  { text: "Воображение важнее знаний. Знания ограничены, воображение охватывает весь мир.", author: "Альберт Эйнштейн" },
  { text: "Человек, никогда не совершавший ошибок, никогда не пробовал ничего нового.", author: "Альберт Эйнштейн" },
  { text: "Чистая математика — это в своём роде поэзия логической идеи.", author: "Альберт Эйнштейн" },
  { text: "Я не ошибся ещё ни разу, просто я нашёл десять тысяч способов, которые не работают.", author: "Томас Эдисон" },
  { text: "Что я понимаю о физике: предмет хорош тем, что он не требует веры, только доказательств.", author: "Лев Ландау" },
  { text: "Нетрудная задача — это та, которую кто-то уже решил до тебя.", author: "Лев Ландау" },
  { text: "Всё, что легко, — бесполезно, а всё, что полезно, — трудно.", author: "Лев Ландау" },
  { text: "Если вы не можете объяснить это просто — вы сами недостаточно хорошо это понимаете.", author: "Ричард Фейнман" },
  { text: "Первый принцип: не обманывайте самого себя — а себя обмануть легче всего.", author: "Ричард Фейнман" },
  { text: "Учиться нужно так, чтобы понять, а не чтобы зазубрить.", author: "Ричард Фейнман" },
  { text: "Математика — царица наук, а арифметика — царица математики.", author: "Карл Фридрих Гаусс" },
  { text: "Математика — это наука, в которой никогда не знаешь, о чём говоришь и верно ли то, что говоришь.", author: "Бертран Рассел" },
  { text: "Математику уже затем учить следует, что она ум в порядок приводит.", author: "Михаил Ломоносов" },
  { text: "Науки юношей питают, отраду старцам подают.", author: "Михаил Ломоносов" },
  { text: "Математика есть лучшее и даже единственное введение в изучение природы.", author: "Дмитрий Писарев" },
  { text: "Вдохновение нужно в геометрии не меньше, чем в поэзии.", author: "Александр Пушкин" },
  { text: "Ум состоит не только в знании, но и в умении прилагать знание на деле.", author: "Аристотель" },
  { text: "Дайте мне точку опоры, и я переверну Землю.", author: "Архимед" },
  { text: "Числа не управляют миром, но показывают, как управляется мир.", author: "Иоганн Гёте" },
  // Russian writers
  { text: "Надо любить жизнь больше, чем смысл жизни.", author: "Фёдор Достоевский" },
  { text: "Счастье не в счастье, а лишь в его достижении.", author: "Фёдор Достоевский" },
  { text: "Терпение, труд и воля — вот что нужно для настоящего дела.", author: "Фёдор Достоевский" },
  { text: "Всякое дело, связанное с трудом, должно привести к большому успеху, потому что труд не обманывает.", author: "Лев Толстой" },
  { text: "Знание только тогда знание, когда оно приобретено усилиями мысли, а не памятью.", author: "Лев Толстой" },
  { text: "Самое трудное дело в мире — думать собственной головой.", author: "Лев Толстой" },
  { text: "Человек образованный — тот, кто умеет учиться.", author: "Антон Чехов" },
  { text: "В человеке должно быть всё прекрасно: и лицо, и одежда, и душа, и мысли.", author: "Антон Чехов" },
  { text: "Краткость — сестра таланта.", author: "Антон Чехов" },
  { text: "О, сколько нам открытий чудных готовят просвещенья дух!", author: "Александр Пушкин" },
  { text: "Ученье свет, а неученье — тьма.", author: "Александр Суворов" },
  { text: "Только упорный труд приводит к совершенству.", author: "Иван Крылов" },
  // Skillio lines
  { text: "Skill — это не дар, а привычка, повторённая сотни раз.", author: "Skillio" },
  { text: "Ошибка в тренажёре — это ошибка, которой не будет на ЦТ.", author: "Skillio" },
  { text: "Пятнадцать минут каждый день сильнее, чем пять часов раз в месяц.", author: "Skillio" },
];

let server: QuoteItem[] | null = null;
let requested = false;
const listeners = new Set<() => void>();

/** Quotes currently shown on the site: the admin-managed set once loaded, otherwise the built-in fallback. */
export function useQuotes(): QuoteItem[] {
  const [, bump] = useState(0);
  useEffect(() => {
    const onChange = () => bump((x) => x + 1);
    listeners.add(onChange);
    if (!requested) {
      requested = true;
      api<QuoteItem[]>("/quotes").then((rows) => {
        if (rows.length) { server = rows; listeners.forEach((f) => f()); }
      }).catch(() => {});
    }
    return () => { listeners.delete(onChange); };
  }, []);
  return server ?? QUOTES;
}

/** A random quote, avoiding the excluded index if possible. */
export function randomQuote(exclude = -1, pool: QuoteItem[] = QUOTES) {
  let i = exclude;
  while (i === exclude && pool.length > 1) i = Math.floor(Math.random() * pool.length);
  return { ...pool[i], index: i };
}

/** `n` distinct random quotes in random order. */
export function randomQuotes(n: number, pool: QuoteItem[] = QUOTES) {
  const idx = pool.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, Math.min(n, pool.length)).map((i) => pool[i]);
}
