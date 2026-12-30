import { installUrl, mobilePlatform } from "@/lib/install";
import { isPublicPage } from "@/lib/public-pages";
import manifest from "../../public/manifest.json";
import { readFileSync } from "node:fs";

test("le lien partageable ne contient ni invitation ni paramètre privé", () => {
  expect(installUrl("https://foyer.example/login?email=prive#invite=secret")).toBe("https://foyer.example/installer");
  expect(isPublicPage("/installer")).toBe(true);
  expect(isPublicPage("/dashboard")).toBe(false);
  expect(isPublicPage("/foyer")).toBe(false);
});

test("distingue Android, iPhone, iPad en mode ordinateur et Mac", () => {
  expect(mobilePlatform("Linux; Android 15", 5)).toBe("android");
  expect(mobilePlatform("iPhone", 5)).toBe("ios");
  expect(mobilePlatform("Macintosh; Intel Mac OS X", 5)).toBe("ios");
  expect(mobilePlatform("Macintosh; Intel Mac OS X", 0)).toBeNull();
});

test("l’application conserve son identité et lance le tableau de bord sans barre de navigation", () => {
  expect(manifest).toMatchObject({ id: "/dashboard", start_url: "/dashboard", display: "standalone", scope: "/" });
  for (const size of [192, 512]) {
    const icon = manifest.icons.find(i => i.sizes === size + "x" + size);
    const png = readFileSync("public" + icon?.src);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
  }
});
