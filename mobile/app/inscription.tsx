import { useRef, useState, type ComponentRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  ScrollView,
  type TextInputProps,
} from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { register, RegisterError } from "../src/lib/api";
import { formFieldFor, MIN_PASSWORD_LENGTH, validateRegistration, type RegisterErrors, type RegisterFields } from "../src/lib/register-form";
import { colors } from "../src/theme/colors";

const EMPTY: RegisterFields = { firstName: "", lastName: "", email: "", password: "", confirmation: "" };

/** Création de compte depuis l'application : identité et identifiants ; le profil se complète ensuite. */
export default function InscriptionScreen() {
  const router = useRouter();
  const [fields, setFields] = useState<RegisterFields>(EMPTY);
  const [errors, setErrors] = useState<RegisterErrors>({});
  const [generalError, setGeneralError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const refs = {
    lastName: useRef<ComponentRef<typeof TextInput>>(null),
    email: useRef<ComponentRef<typeof TextInput>>(null),
    password: useRef<ComponentRef<typeof TextInput>>(null),
    confirmation: useRef<ComponentRef<typeof TextInput>>(null),
  };

  const update = (key: keyof RegisterFields) => (value: string) => {
    setFields((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = async () => {
    const found = validateRegistration(fields);
    setErrors(found);
    setGeneralError("");
    if (Object.keys(found).length > 0) return;
    setLoading(true);
    try {
      await register({
        first_name: fields.firstName.trim(),
        last_name: fields.lastName.trim(),
        email: fields.email.trim(),
        password: fields.password,
      });
      // Compte créé et session ouverte : on propose de compléter le profil pour calculer les objectifs
      router.replace({ pathname: "/(tabs)/profile", params: { bienvenue: "1" } });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Inscription impossible";
      const field = error instanceof RegisterError ? formFieldFor(error.field) : undefined;
      if (field) setErrors({ [field]: message });
      else setGeneralError(message);
    } finally {
      setLoading(false);
    }
  };

  const field = (key: keyof RegisterFields, label: string, icon: keyof typeof Ionicons.glyphMap, props: TextInputProps, next?: keyof typeof refs) => (
    <View style={s.inputGroup}>
      <Text style={s.label}>{label}</Text>
      <View style={[s.inputWrapper, errors[key] && s.inputWrapperError]}>
        <Ionicons name={icon} size={20} color={colors.gray[400]} style={s.inputIcon} />
        <TextInput
          ref={key === "firstName" ? undefined : refs[key as keyof typeof refs]}
          style={s.input}
          placeholderTextColor={colors.gray[400]}
          value={fields[key]}
          onChangeText={update(key)}
          accessibilityLabel={label}
          returnKeyType={next ? "next" : "done"}
          onSubmitEditing={() => (next ? refs[next].current?.focus() : submit())}
          blurOnSubmit={!next}
          {...props}
        />
        {(key === "password" || key === "confirmation") && (
          <TouchableOpacity
            style={s.eyeBtn}
            onPress={() => setShowPassword(!showPassword)}
            hitSlop={10}
            accessibilityLabel={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
          >
            <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={20} color={colors.gray[400]} />
          </TouchableOpacity>
        )}
      </View>
      {errors[key] ? <Text style={s.fieldError}>{errors[key]}</Text> : null}
    </View>
  );

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.container}>
      <ScrollView contentContainerStyle={s.inner} keyboardShouldPersistTaps="handled">
        <TouchableOpacity onPress={() => router.replace("/login")} style={s.backBtn} accessibilityLabel="Retour à la connexion">
          <Ionicons name="arrow-back" size={22} color={colors.gray[600]} />
        </TouchableOpacity>

        <View style={s.header}>
          <Text style={s.title}>Créer un compte</Text>
          <Text style={s.subtitle}>Vous compléterez ensuite votre profil pour calculer vos objectifs nutritionnels.</Text>
        </View>

        <View style={s.form}>
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              {field("firstName", "Prénom", "person-outline", { autoComplete: "given-name", textContentType: "givenName", autoCapitalize: "words" }, "lastName")}
            </View>
            <View style={{ flex: 1 }}>
              {field("lastName", "Nom", "person-outline", { autoComplete: "family-name", textContentType: "familyName", autoCapitalize: "words" }, "email")}
            </View>
          </View>
          {field("email", "Email", "mail-outline", {
            placeholder: "exemple@email.com", keyboardType: "email-address", autoCapitalize: "none", autoComplete: "email", textContentType: "emailAddress",
          }, "password")}
          {field("password", "Mot de passe", "lock-closed-outline", {
            placeholder: `${MIN_PASSWORD_LENGTH} caractères minimum`, secureTextEntry: !showPassword, autoComplete: "new-password", textContentType: "newPassword",
            style: [s.input, { paddingRight: 44 }],
          }, "confirmation")}
          {field("confirmation", "Confirmer le mot de passe", "lock-closed-outline", {
            secureTextEntry: !showPassword, autoComplete: "new-password", textContentType: "newPassword", style: [s.input, { paddingRight: 44 }],
          })}

          {generalError ? <Text style={s.generalError} accessibilityRole="alert">{generalError}</Text> : null}

          <TouchableOpacity style={[s.submitBtn, loading && { opacity: 0.7 }]} onPress={submit} disabled={loading} activeOpacity={0.85}>
            {loading ? <ActivityIndicator color={colors.white} /> : <Text style={s.submitText}>Créer mon compte</Text>}
          </TouchableOpacity>

          <TouchableOpacity style={s.loginLink} onPress={() => router.replace("/login")} activeOpacity={0.7}>
            <Text style={s.loginLinkText}>
              Déjà un compte ? <Text style={s.loginLinkBold}>Se connecter</Text>
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.warm[50] },
  inner: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 24, paddingVertical: 32 },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.gray[100], justifyContent: "center", alignItems: "center", marginBottom: 16 },
  header: { marginBottom: 24 },
  title: { fontSize: 28, fontWeight: "800", color: colors.gray[900], letterSpacing: -0.5 },
  subtitle: { fontSize: 14, color: colors.gray[500], marginTop: 6, lineHeight: 20 },
  form: { gap: 14 },
  row: { flexDirection: "row", gap: 10 },
  inputGroup: { gap: 6 },
  label: { fontSize: 13, fontWeight: "700", color: colors.gray[700] },
  inputWrapper: {
    flexDirection: "row", alignItems: "center", backgroundColor: colors.white, borderRadius: 14,
    borderWidth: 1.5, borderColor: colors.gray[200], paddingHorizontal: 14,
  },
  inputWrapperError: { borderColor: colors.red[400] },
  inputIcon: { marginRight: 10 },
  input: { flex: 1, fontSize: 15, color: colors.gray[900], paddingVertical: 14, minWidth: 0 },
  eyeBtn: { position: "absolute", right: 14, padding: 4 },
  fieldError: { fontSize: 12, color: colors.red[600] },
  generalError: { fontSize: 13, color: colors.red[600], backgroundColor: colors.red[50], borderRadius: 10, padding: 10 },
  submitBtn: {
    backgroundColor: colors.primary[500], borderRadius: 14, paddingVertical: 16, alignItems: "center", marginTop: 6,
    shadowColor: colors.primary[500], shadowOpacity: 0.3, shadowRadius: 8, elevation: 4,
  },
  submitText: { color: colors.white, fontSize: 16, fontWeight: "700" },
  loginLink: { marginTop: 10, alignItems: "center" },
  loginLinkText: { fontSize: 14, color: colors.gray[500] },
  loginLinkBold: { color: colors.primary[600], fontWeight: "700" },
});
