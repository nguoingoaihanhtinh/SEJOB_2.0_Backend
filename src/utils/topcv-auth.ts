import axios from "axios";

let topcvToken: string | null = null;
let tokenExpiry: number = 0;

export async function getTopCVAccessToken(): Promise<string | null> {
  if (topcvToken !== null && Date.now() < tokenExpiry) {
    return topcvToken;
  }

  try {
    const response = await axios.post(
      `${process.env.TOPCV_API_URL}/auth/login`,
      {
        email: process.env.TOPCV_SCHOOL_EMAIL,
        password: process.env.TOPCV_SCHOOL_PASSWORD,
      },
      {
        timeout: 10000,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
          "Content-Type": "application/json",
          Origin: "https://www.topcv.vn",
          Referer: "https://www.topcv.vn/",
          "Sec-Ch-Ua": '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
          "Sec-Ch-Ua-Mobile": "?0",
          "Sec-Ch-Ua-Platform": '"Windows"',
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "cross-site",
        },
      },
    );

    const { data } = response;
    if (!data?.success || !data.data?.access_token) {
      console.error("TopCV login failed:", data?.message || "Unknown error");
      return null;
    }

    const newToken = data.data.access_token;
    topcvToken = newToken;
    tokenExpiry = Date.now() + (data.data.expires_in ? data.data.expires_in * 1000 : 3600000);
    return newToken;
  } catch (error: any) {
    console.error("TopCV login error:", {
      message: error.message,
      status: error.response?.status,
      data: error.response?.data,
      url: `${process.env.TOPCV_API_URL}/auth/login`,
      email: process.env.TOPCV_SCHOOL_EMAIL,
    });
    return null;
  }
}
