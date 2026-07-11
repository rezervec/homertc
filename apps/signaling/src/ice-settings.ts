import {
  IceSettingsSchema,
  buildIceSettingsResponse,
  defaultIceSettings,
  normalizeIceSettings,
  type IceSettings,
  type IceSettingsResponse,
} from "@homertc/protocol";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const moduleDirectory = dirname(fileURLToPath(import.meta.url));

export const DEFAULT_ICE_SETTINGS_PATH = resolve(
  moduleDirectory,
  "../../../data/ice-servers.json",
);

export class IceSettingsStore {
  constructor(private readonly filePath = DEFAULT_ICE_SETTINGS_PATH) {}

  async read(): Promise<IceSettings> {
    try {
      const rawSettings = await readFile(this.filePath, "utf8");
      const parsedSettings = JSON.parse(rawSettings) as unknown;

      return normalizeIceSettings(IceSettingsSchema.parse(parsedSettings));
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") {
        return defaultIceSettings;
      }

      throw new Error(
        `Could not read ICE settings: ${getErrorMessage(error)}`,
        {
          cause: error,
        },
      );
    }
  }

  async write(settings: IceSettings): Promise<IceSettings> {
    const nextSettings = normalizeIceSettings(
      IceSettingsSchema.parse(settings),
    );

    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(
      this.filePath,
      `${JSON.stringify(nextSettings, null, 2)}\n`,
      "utf8",
    );

    return nextSettings;
  }

  async readResponse(): Promise<IceSettingsResponse> {
    return buildIceSettingsResponse(await this.read());
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "Unknown error.";
}
