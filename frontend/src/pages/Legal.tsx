import { ArrowLeft } from "lucide-react";
import { Link, Navigate, useParams } from "react-router-dom";
import { Logo, Toggles } from "../components/bits";
import { useI18n, type Lang } from "../i18n";

/* ВАЖНО: заполните реквизиты оператора и согласуйте тексты с юристом перед запуском. */
const OP = {
  name: "[Наименование юр. лица / ФИО ИП]",
  unp: "[УНП]",
  address: "[Юридический адрес, Республика Беларусь]",
  email: "[privacy@example.by]",
  updated: "01.01.2026",
};

type Doc = { title: string; body: [string, string[]][] };

const ru: Record<string, Doc> = {
  privacy: {
    title: "Политика в отношении обработки персональных данных",
    body: [
      ["1. Оператор", [
        `Оператор персональных данных: ${OP.name}, УНП ${OP.unp}, ${OP.address}. Контакт по вопросам обработки данных: ${OP.email}.`,
        "Политика разработана в соответствии с Законом Республики Беларусь от 07.05.2021 № 99-З «О защите персональных данных».",
      ]],
      ["2. Какие данные мы обрабатываем", [
        "Адрес электронной почты, имя, хэш пароля (сам пароль не хранится), идентификатор и фото профиля Google (при входе через Google), дата согласия и версия принятых условий, язык интерфейса, техническая информация о сессиях (User-Agent, время входа).",
      ]],
      ["3. Цели и правовые основания", [
        "Регистрация и аутентификация, предоставление доступа к сервису, обеспечение безопасности, связь с пользователем. Основание — согласие субъекта персональных данных (ст. 5 Закона № 99-З), а также исполнение договора.",
      ]],
      ["4. Сроки хранения", [
        "Данные хранятся, пока действует аккаунт. После удаления аккаунта персональные данные удаляются из базы данных без возможности восстановления; резервные копии перезаписываются в установленный срок ротации.",
      ]],
      ["5. Права субъекта", [
        "Вы вправе: получать информацию об обработке своих данных и их копию («Настройки → Скачать мои данные»); требовать изменения данных; отозвать согласие и требовать прекращения обработки и удаления («Настройки → Удалить аккаунт»); обжаловать действия оператора в Национальный центр защиты персональных данных. Заявления направляйте на адрес, указанный в п. 1; ответ предоставляется в течение 15 дней.",
      ]],
      ["6. Трансграничная передача", [
        "Данные хранятся на серверах, расположенных в [Республика Беларусь / укажите страну]. При входе через Google идентификационные данные передаются Google LLC (США); эта передача осуществляется только по вашему выбору и с вашего согласия, вы информированы о возможном отсутствии в стране получателя надлежащего уровня защиты прав субъектов (ст. 9 Закона № 99-З). Вы можете не использовать вход через Google.",
      ]],
      ["7. Защита данных", [
        "Применяются правовые, организационные и технические меры: шифрование каналов (HTTPS), хэширование паролей Argon2, ограничение доступа, ограничение частоты запросов, ротация сессионных токенов.",
      ]],
      ["8. Изменения", [`Редакция от ${OP.updated}. Существенные изменения будут доведены до пользователей.`]],
    ],
  },
  terms: {
    title: "Условия использования сервиса",
    body: [
      ["1. Общие положения", [
        `Настоящие условия являются публичной офертой ${OP.name} (УНП ${OP.unp}) на использование сервиса. Регистрация означает акцепт оферты.`,
      ]],
      ["2. Аккаунт", ["Пользователь обязан указывать достоверные данные, хранить пароль в тайне и несёт ответственность за действия под своим аккаунтом."]],
      ["3. Допустимое использование", ["Запрещено использовать сервис в целях, нарушающих законодательство Республики Беларусь, нарушать работу сервиса и права третьих лиц."]],
      ["4. Оплата", [
        "Стоимость тарифов указана на странице «Тариф и оплата» в белорусских рублях за один месяц. Оплата производится банковской картой через платёжного провайдера [bePaid / укажите]; данные карты обрабатывает провайдер, сервис хранит только токен карты и последние 4 цифры.",
        "Разовая оплата продлевает тариф на один месяц. При оформлении подписки пользователь поручает ежемесячное автоматическое списание стоимости тарифа с сохранённой карты до отмены. Автопродление отключается в любой момент на странице «Тариф и оплата»; оплаченный период при этом сохраняется. При неудачном списании выполняется до трёх повторных попыток, после чего аккаунт переводится на бесплатный тариф.",
        "[Порядок возврата средств и реквизиты для претензий — заполните.]",
      ]],
      ["5. Ответственность", ["Сервис предоставляется «как есть» в пределах, допускаемых законодательством Республики Беларусь. Споры разрешаются по праву Республики Беларусь."]],
      ["6. Изменения условий", [`Редакция от ${OP.updated}. При изменении условий пользователь будет уведомлён.`]],
    ],
  },
  cookies: {
    title: "Политика использования cookie",
    body: [
      ["Что мы используем", [
        "Только технически необходимые данные: cookie refresh_token (httpOnly, поддержание сессии) и localStorage-значения theme (тема оформления), lang (язык интерфейса) и cookie_ack (подтверждение уведомления). Аналитические и рекламные cookie не используются.",
        "При использовании входа через Google загружается скрипт Google Identity Services, который может устанавливать собственные cookie.",
      ]],
    ],
  },
};

const en: Record<string, Doc> = {
  privacy: {
    title: "Personal Data Processing Policy",
    body: [
      ["1. Operator", [
        `Personal data operator: ${OP.name}, UNP ${OP.unp}, ${OP.address}. Contact for data processing matters: ${OP.email}.`,
        "This policy has been developed in accordance with Law of the Republic of Belarus No. 99-Z of 07.05.2021 \"On Personal Data Protection\".",
      ]],
      ["2. What data we process", [
        "Email address, name, password hash (the password itself is not stored), Google ID and profile photo (when signing in with Google), consent date and version of the accepted terms, interface language, technical session information (User-Agent, sign-in time).",
      ]],
      ["3. Purposes and legal grounds", [
        "Registration and authentication, providing access to the service, ensuring security, communicating with the user. Legal grounds: consent of the data subject (Art. 5 of Law No. 99-Z) and performance of a contract.",
      ]],
      ["4. Retention periods", [
        "Data is kept while the account exists. After the account is deleted, personal data is permanently removed from the database; backups are overwritten within the established rotation period.",
      ]],
      ["5. Data subject rights", [
        "You have the right to: receive information about the processing of your data and a copy of it (\"Settings → Download my data\"); request changes to your data; withdraw consent and request that processing stop and the data be deleted (\"Settings → Delete account\"); appeal the operator's actions to the National Personal Data Protection Center. Send requests to the address specified in clause 1; a response is provided within 15 days.",
      ]],
      ["6. Cross-border transfer", [
        "Data is stored on servers located in [Republic of Belarus / specify country]. When signing in with Google, identification data is transferred to Google LLC (USA); this transfer happens only at your choice and with your consent, and you are informed that the recipient country may not provide an adequate level of protection of data subjects' rights (Art. 9 of Law No. 99-Z). You may choose not to use Google sign-in.",
      ]],
      ["7. Data protection", [
        "Legal, organizational and technical measures are applied: channel encryption (HTTPS), Argon2 password hashing, access restriction, request rate limiting, session token rotation.",
      ]],
      ["8. Changes", [`Version of ${OP.updated}. Users will be notified of material changes.`]],
    ],
  },
  terms: {
    title: "Terms of Use",
    body: [
      ["1. General provisions", [
        `These terms constitute a public offer by ${OP.name} (UNP ${OP.unp}) to use the service. Registration means acceptance of the offer.`,
      ]],
      ["2. Account", ["The user must provide accurate information, keep the password secret and is responsible for all actions performed under their account."]],
      ["3. Acceptable use", ["It is prohibited to use the service for purposes that violate the legislation of the Republic of Belarus, to disrupt the service or to infringe the rights of third parties."]],
      ["4. Payment", [
        "Plan prices are listed on the \"Plan & billing\" page in Belarusian rubles per month. Payment is made by bank card through the payment provider [bePaid / specify]; card data is processed by the provider, the service stores only a card token and the last 4 digits.",
        "A one-off payment extends the plan by one month. By subscribing, the user authorizes a monthly automatic charge of the plan price to the saved card until cancelled. Auto-renewal can be turned off at any time on the \"Plan & billing\" page; the paid period remains available. If a charge fails, up to three retries are made, after which the account is moved to the free plan.",
        "[Refund policy and contact details for claims — fill in.]",
      ]],
      ["5. Liability", ["The service is provided \"as is\" to the extent permitted by the legislation of the Republic of Belarus. Disputes are governed by the law of the Republic of Belarus."]],
      ["6. Changes to the terms", [`Version of ${OP.updated}. Users will be notified of changes to the terms.`]],
    ],
  },
  cookies: {
    title: "Cookie Policy",
    body: [
      ["What we use", [
        "Only strictly necessary data: the refresh_token cookie (httpOnly, keeps you signed in) and the localStorage values theme (color theme), lang (interface language) and cookie_ack (notice acknowledgement). No analytics or advertising cookies are used.",
        "When you use Google sign-in, the Google Identity Services script is loaded, which may set its own cookies.",
      ]],
    ],
  },
};

const docs: Record<Lang, Record<string, Doc>> = { ru, en };

export default function Legal() {
  const { doc } = useParams();
  const { lang, t } = useI18n();
  const d = doc ? docs[lang][doc] : undefined;
  if (!d) return <Navigate to="/" replace />;
  return (
    <div className="legal">
      <div className="auth-top"><Logo /><Toggles /></div>
      <main id="main-content"><article className="glass panel">
        <Link to="/" className="back"><ArrowLeft size={16} /> {t.common.toHome}</Link>
        <h1>{d.title}</h1>
        {lang === "en" && <p className="muted">This translation is provided for convenience. In case of any discrepancy, the Russian version prevails.</p>}
        {d.body.map(([h, ps]) => (
          <section key={h}><h3>{h}</h3>{ps.map((p) => <p key={p}>{p}</p>)}</section>
        ))}
      </article></main>
    </div>
  );
}
