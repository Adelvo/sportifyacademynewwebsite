import type { LegalPage } from "../types";

export const legalNotice =
  "PLACEHOLDER: This page is not final and is not legal advice. The client's lawyer must write the final text. Each section below only says what the final text should cover.";

const todo = "[TODO: lawyer to write this section]";

export const privacyPage: LegalPage = {
  meta: {
    title: "Privacy Policy | Sportify Academy",
    description: "How Sportify Academy handles personal data. Placeholder text, awaiting review by the client's lawyer.",
    path: "/privacy",
  },
  heading: "Privacy Policy",
  sections: [
    { title: "Who we are", text: `The legal name and contact details of the company. ${todo}` },
    {
      title: "What data we collect",
      text: `Data you send us, for example on WhatsApp: names, children's details, phone numbers, email addresses, and test results. ${todo}`,
    },
    {
      title: "Children's data",
      text: `How we handle data about children, including parental consent, test results and genetics data. ${todo}`,
    },
    {
      title: "How we use data",
      text: `Replying to requests, managing bookings, sending reports and, with consent, sending offers. ${todo}`,
    },
    {
      title: "Who receives data",
      text: `Service providers such as WhatsApp and hosting, and any transfers outside the UAE. With consent, anonymous website analytics and session recordings are processed by PostHog (EU hosting); see the Cookie Policy. ${todo}`,
    },
    { title: "How long we keep data", text: `How long each type of data is kept. ${todo}` },
    { title: "Your rights", text: `How to see, correct or delete data, and how to withdraw consent. ${todo}` },
  ],
};

export const termsPage: LegalPage = {
  meta: {
    title: "Terms | Sportify Academy",
    description: "Terms for using the Sportify Academy website and services. Placeholder text, awaiting review by the client's lawyer.",
    path: "/terms",
  },
  heading: "Terms",
  sections: [
    { title: "Using this website", text: `The rules for using this website. ${todo}` },
    { title: "Bookings and payment", text: `How bookings and payments work. ${todo}` },
    { title: "Cancellations and refunds", text: `What happens if a booking is changed or cancelled. ${todo}` },
    {
      title: "Reports and results",
      text: `What an assessment report does and does not promise, and that it is not medical advice. ${todo}`,
    },
    { title: "Liability", text: `The limits of the company's liability, including safety during tests. ${todo}` },
    { title: "Governing law", text: `Which law and courts apply. ${todo}` },
  ],
};

export const cookiesPage: LegalPage = {
  meta: {
    title: "Cookie Policy | Sportify Academy",
    description: "How the Sportify Academy website uses cookies. Placeholder text, awaiting review by the client's lawyer.",
    path: "/cookies",
  },
  heading: "Cookie Policy",
  sections: [
    {
      title: "What this website stores",
      text: `This website stores your cookie choice in the browser. Analytics storage is described below and is used only with your consent. ${todo}`,
    },
    {
      title: "Third-party content",
      text: `Pages with a map load it from Google Maps when a visitor scrolls near it. Most video players load only when a visitor presses the button. The video in the “Why Sportify Academy?” section on the homepage loads from YouTube and plays without sound when a visitor scrolls to it. These services may set their own cookies. ${todo}`,
    },
    {
      title: "Analytics",
      text: `Only if you agree, this website uses PostHog analytics, hosted in the EU (Frankfurt). It stores a random visitor ID in a first-party cookie and in local storage (names starting with "ph_"), and your choice under "sa_analytics_consent". It records which pages and sections are viewed and for how long, how far pages are scrolled, where on the page clicks land, sampled mouse movement, page speed, and the referring website or campaign. If you also allow session recordings, some visits are recorded; everything typed into forms is hidden before it leaves your browser. Form contents, names, emails and phone numbers are never sent to analytics. Analytics stays off if your browser sends Do Not Track or Global Privacy Control. You can change or withdraw your choice below at any time. ${todo}`,
    },
  ],
};
