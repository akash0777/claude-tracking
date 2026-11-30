import {
  createPool,
  type Pool,
  type PoolConnection,
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";

type SqlParameter = string | number | bigint | boolean | Date | null;

type DatabaseClient = {
  query<T extends RowDataPacket = RowDataPacket>(
    text: string,
    params?: SqlParameter[],
  ): Promise<T[]>;
  execute(text: string, params?: SqlParameter[]): Promise<ResultSetHeader>;
};

const globalForCodePulse = globalThis as typeof globalThis & {
  codePulsePool?: Pool;
};

export function databaseConfigured() {
  return Boolean(process.env.DATABASE_URL);
}

function getPool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const url = new URL(connectionString);
  if (url.protocol !== "mysql:") {
    throw new Error("DATABASE_URL must use the mysql:// scheme.");
  }
  const sslMode = url.searchParams.get("ssl-mode")
    ?? url.searchParams.get("sslmode")
    ?? url.searchParams.get("ssl");
  url.searchParams.delete("ssl-mode");
  url.searchParams.delete("sslmode");
  url.searchParams.delete("ssl");

  globalForCodePulse.codePulsePool ??= createPool({
    uri: url.toString(),
    ssl: sslMode && !["0", "false", "disable", "disabled"].includes(sslMode.toLowerCase())
      // Hosts like Aiven sign with a private CA; trust it explicitly instead of disabling verification.
      ? { ca: process.env.DATABASE_CA_CERT || undefined }
      : undefined,
    connectionLimit: process.env.NODE_ENV === "production" ? 2 : 10,
    connectTimeout: 5_000,
    waitForConnections: true,
    queueLimit: 0,
    timezone: "Z",
    dateStrings: ["DATE"],
    decimalNumbers: true,
  });
  return globalForCodePulse.codePulsePool;
}

export function compileSql(text: string, params: SqlParameter[] = []) {
  const values: SqlParameter[] = [];
  const sql = text.replace(/\$(\d+)/g, (_placeholder, index: string) => {
    const parameterIndex = Number(index) - 1;
    if (parameterIndex < 0 || parameterIndex >= params.length) {
      throw new Error(`SQL placeholder $${index} has no matching parameter.`);
    }

    const value = params[parameterIndex];
    values.push(
      typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
        ? new Date(value)
        : value,
    );
    return "?";
  });
  return { sql, values };
}

async function queryWith<T extends RowDataPacket = RowDataPacket>(
  connection: Pool | PoolConnection,
  text: string,
  params: SqlParameter[] = [],
): Promise<T[]> {
  const statement = compileSql(text, params);
  const [rows] = await connection.query<T[]>(statement.sql, statement.values);
  return rows;
}

async function executeWith(
  connection: Pool | PoolConnection,
  text: string,
  params: SqlParameter[] = [],
): Promise<ResultSetHeader> {
  const statement = compileSql(text, params);
  const [result] = await connection.execute<ResultSetHeader>(statement.sql, statement.values);
  return result;
}

export function query<T extends RowDataPacket = RowDataPacket>(
  text: string,
  params: SqlParameter[] = [],
) {
  return queryWith<T>(getPool(), text, params);
}

export function execute(text: string, params: SqlParameter[] = []) {
  return executeWith(getPool(), text, params);
}

export async function transaction<T>(
  work: (database: DatabaseClient) => Promise<T>,
): Promise<T> {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const database: DatabaseClient = {
      query: <Row extends RowDataPacket = RowDataPacket>(
        text: string,
        params: SqlParameter[] = [],
      ) => queryWith<Row>(connection, text, params),
      execute: (text: string, params: SqlParameter[] = []) =>
        executeWith(connection, text, params),
    };
    const result = await work(database);
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        "The database transaction failed and could not be rolled back.",
      );
    }
    throw error;
  } finally {
    connection.release();
  }
}
