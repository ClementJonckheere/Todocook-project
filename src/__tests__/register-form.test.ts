// Validation de l'écran d'inscription mobile (module sans dépendance React Native)
import { formFieldFor, validateRegistration } from "../../mobile/src/lib/register-form";

describe("formulaire d'inscription mobile", () => {
  const valid = { firstName: "Noa", lastName: "Martin", email: "noa@example.fr", password: "motdepasse1", confirmation: "motdepasse1" };

  it("accepte un formulaire complet", () => {
    expect(validateRegistration(valid)).toEqual({});
  });

  it("signale chaque champ invalide", () => {
    expect(validateRegistration({ firstName: " ", lastName: "", email: "noa@", password: "court", confirmation: "autre" })).toEqual({
      firstName: "Indiquez votre prénom.",
      lastName: "Indiquez votre nom.",
      email: "Adresse e-mail invalide.",
      password: "Au moins 8 caractères.",
      confirmation: "Les deux mots de passe ne correspondent pas.",
    });
    expect(validateRegistration({ ...valid, confirmation: "motdepasse2" })).toEqual({ confirmation: "Les deux mots de passe ne correspondent pas." });
  });

  it("rattache les erreurs du serveur au bon champ", () => {
    expect(formFieldFor("email")).toBe("email");
    expect(formFieldFor("first_name")).toBe("firstName");
    expect(formFieldFor("body")).toBeUndefined();
    expect(formFieldFor(undefined)).toBeUndefined();
  });
});
