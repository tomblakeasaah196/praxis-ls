/**
 * What a phone shows somebody who reads French: the headline and first words of
 * the same alert's email (mail/words.js), never the English the bell stores.
 */
"use strict";

const { pushInFrench } = require("../../src/modules/notification/notification.mail");
const { WORDS } = require("../../src/shared/notifications/mail/words");

const say = (notification) => pushInFrench({ notification, tz: "Africa/Douala" });

describe("an alert on a French phone", () => {
  test("says what its email says", () => {
    expect(say({
      eventTypeKey: "task.pinged", title: "Paul Ndongo pinged you about a task", body: "Clear the container: is it out?",
      about: { actor: "Paul Ndongo", text: "is it out?", textBy: "Paul Ndongo" },
    })).toEqual({ title: "Paul Ndongo vous relance sur une tâche", body: "is it out?" });
  });

  test("leaves a message and its sender alone", () => {
    const message = { title: "Paul Ndongo", body: "The container is out.", about: { text: "The container is out.", textBy: "Paul Ndongo" } };
    for (const eventTypeKey of ["comms.message_posted", "client_message.received", "email.thread.created"]) {
      expect(say({ eventTypeKey, ...message })).toEqual({ title: "Paul Ndongo", body: "The container is out." });
    }
  });

  test("names a photo or a voice note, which have no words of their own", () => {
    expect(say({
      eventTypeKey: "client_message.received", title: "Acme · SM-1", body: "Paul: Sent a voice note",
      about: { textBy: "Paul", facts: [[["Sent", "Envoi"], { say: ["A voice note", "Une note vocale"] }]] },
    })).toEqual({ title: "Acme · SM-1", body: "Paul : Une note vocale" });
  });

  test("every kind of alert has a French headline", () => {
    const FROM_A_PERSON = ["comms.message_posted", "client_message.received", "email.thread.created", "email.thread.replied"];
    const kinds = Object.keys(WORDS).filter((kind) => !FROM_A_PERSON.includes(kind));
    expect(kinds.length).toBeGreaterThan(100);
    const english = kinds.filter((eventTypeKey) => {
      const { title } = say({ eventTypeKey, title: "The stored English headline", body: "The stored English line.", about: {} });
      return !title || title === "The stored English headline";
    });
    expect(english).toEqual([]);
  });
});
