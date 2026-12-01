import { DEFAULT_SETTINGS, dropRemovedSettings } from "../src/constants";
import type { PluginSettings } from "../src/types";

describe("dropRemovedSettings", () => {
	test("deletes tag_correcter from saved settings and asks for a save", () => {
		const settings = { ...DEFAULT_SETTINGS, tag_correcter: true } as PluginSettings;
		expect(dropRemovedSettings(settings)).toBe(true);
		expect("tag_correcter" in settings).toBe(false);
	});

	test("leaves current settings alone", () => {
		const settings = { ...DEFAULT_SETTINGS };
		expect(dropRemovedSettings(settings)).toBe(false);
		expect(settings).toEqual(DEFAULT_SETTINGS);
	});
});
