/** Vérifications de l'écran d'inscription (le serveur revalide tout). */

export interface RegisterFields {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  confirmation: string;
}

export type RegisterErrors = Partial<Record<keyof RegisterFields, string>>;

export const MIN_PASSWORD_LENGTH = 8;

export function validateRegistration(fields: RegisterFields): RegisterErrors {
  const errors: RegisterErrors = {};
  if (!fields.firstName.trim()) errors.firstName = "Indiquez votre prénom.";
  if (!fields.lastName.trim()) errors.lastName = "Indiquez votre nom.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim())) errors.email = "Adresse e-mail invalide.";
  if (fields.password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Au moins ${MIN_PASSWORD_LENGTH} caractères.`;
  } else if (fields.password.length > 200) {
    errors.password = "200 caractères maximum.";
  }
  if (fields.confirmation !== fields.password) errors.confirmation = "Les deux mots de passe ne correspondent pas.";
  return errors;
}

/** Champ du serveur (zod) → champ du formulaire. */
export function formFieldFor(serverField: string | undefined): keyof RegisterFields | undefined {
  switch (serverField) {
    case "email": return "email";
    case "password": return "password";
    case "first_name": return "firstName";
    case "last_name": return "lastName";
    default: return undefined;
  }
}
