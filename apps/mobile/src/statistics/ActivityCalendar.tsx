import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { useMessages } from "../product/i18n";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
import { StatCard } from "./StatCard";
import { calendarMonth, dateLabel } from "./chart-data";
import type { DailyActivity } from "./types";
export function ActivityCalendar({ days }: { days: DailyActivity[] }) {
  const t = useMessages(),
    language = t("en_95fa81"),
    months = useMemo(
      () => [...new Set(days.map((d) => d.date.slice(0, 7)))],
      [days],
    ),
    [chosen, setChosen] = useState(months.at(-1)!),
    [selected, setSelected] = useState<string | null>(null),
    month = months.includes(chosen) ? chosen : months.at(-1)!,
    index = months.indexOf(month),
    cells = calendarMonth(month),
    lookup = new Map(days.map((d) => [d.date, d])),
    maximum = days.reduce((maximum, day) => Math.max(maximum, day.answers), 1),
    current = selected ? lookup.get(selected) : null;
  const title = new Intl.DateTimeFormat(language === "ru" ? "ru-RU" : "en-US", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(new Date(month + "-01T12:00:00Z"));
  return (
    <StatCard
      title={t("activity_calendar_305208")}
      description={t(
        "answers_by_study_day_select_a_day_to_see_its_count_529907",
      )}
      testID="stats-calendar"
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        {[-1, 0, 1].map((direction) =>
          direction === 0 ? (
            <AppText
              key={direction}
              variant="caption"
              style={{ flex: 1, textAlign: "center" }}
            >
              {title}
            </AppText>
          ) : (
            <Pressable
              key={direction}
              accessibilityRole="button"
              accessibilityLabel={
                direction < 0
                  ? t("previous_month_bd5f2e")
                  : t("next_month_5849c3")
              }
              disabled={
                direction < 0 ? index === 0 : index === months.length - 1
              }
              onPress={() => {
                setChosen(months[index + direction]);
                setSelected(null);
              }}
              style={{
                width: 44,
                height: 44,
                justifyContent: "center",
                alignItems: "center",
                borderRadius: 12,
                backgroundColor: colors.surfaceMuted,
                opacity: (
                  direction < 0 ? index === 0 : index === months.length - 1
                )
                  ? 0.4
                  : 1,
              }}
            >
              <AppText>{direction < 0 ? "‹" : "›"}</AppText>
            </Pressable>
          ),
        )}
      </View>
      <View style={{ flexDirection: "row" }}>
        {t("mon_tue_wed_thu_fri_sat_sun_fa8b48")
          .split(",")
          .map((name) => (
            <AppText
              key={name}
              muted
              variant="caption"
              style={{ width: "14.2857%", textAlign: "center", fontSize: 10 }}
            >
              {name}
            </AppText>
          ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {cells.map((date, i) => {
          const day = date ? lookup.get(date) : undefined,
            level = day?.answers
              ? Math.min(4, 1 + Math.floor((3 * day.answers) / maximum))
              : 0;
          return (
            <View
              key={date || "pad" + i}
              style={{ width: "14.2857%", padding: 2 }}
            >
              {date ? (
                <Pressable
                  disabled={!day}
                  accessibilityRole="button"
                  accessibilityLabel={
                    dateLabel(date, language, true) +
                    ": " +
                    (day?.answers || 0) +
                    " " +
                    t("answers_16ec85")
                  }
                  accessibilityState={{
                    selected: selected === date,
                    disabled: !day,
                  }}
                  onPress={() => setSelected(date)}
                  style={{
                    height: 44,
                    borderRadius: 8,
                    justifyContent: "center",
                    alignItems: "center",
                    backgroundColor: day
                      ? ["#191633", "#223456", "#304d7b", "#4c80ba", "#74b8ff"][
                          level
                        ]
                      : "transparent",
                    borderWidth: 1,
                    borderColor: selected === date ? colors.ink : "transparent",
                    opacity: day ? 1 : 0.25,
                  }}
                >
                  <AppText
                    variant="caption"
                    style={{
                      fontSize: 12,
                      color: level === 4 ? colors.page : colors.ink,
                    }}
                  >
                    {Number(date.slice(-2))}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>
      {current ? (
        <AppText accessibilityLiveRegion="polite">
          {dateLabel(current.date, language, true)} · {current.answers}{" "}
          {t("answers_16ec85")}
        </AppText>
      ) : (
        <AppText muted variant="caption">
          {t("darker_means_fewer_answers_brighter_means_more_248094")}
        </AppText>
      )}
    </StatCard>
  );
}
