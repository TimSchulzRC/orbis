// "Choose a date…": a month to tap a day in. The day counts at once, the check closes the sheet.

import { DatePicker, Host } from "@expo/ui/swift-ui";
import { datePickerStyle, labelsHidden, tint } from "@expo/ui/swift-ui/modifiers";
import { todayISO } from "@orbis/core/date";
import { dateEnd } from "@orbis/core/traits";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { ScrollView, StyleSheet, useColorScheme } from "react-native";
import { useRepo } from "../lib/hooks";
import { t } from "../lib/i18n";
import { setDue } from "../ui/actions";
import { fromDate, toDate } from "../ui/props";
import { ACCENT, C, GUTTER } from "../ui/theme";

export default function ChooseDate() {
	const { space, id, prop } = useLocalSearchParams<{ space: string; id: string; prop: string }>();
	const dark = useColorScheme() === "dark";
	const repo = useRepo(space);
	const item = repo?.get(id);
	const def =
		item &&
		repo
			?.index()
			.schemaOf(item)
			?.properties.find((p) => p.id === prop);
	const value = item?.props[prop];
	const day = typeof value === "string" ? dateEnd(value) : "";
	return (
		<>
			<Stack.Screen options={{ title: def?.name ?? "" }} />
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Button icon="checkmark" onPress={() => router.back()} variant="done">
					{t("mobile.done")}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<ScrollView
				contentContainerStyle={styles.content}
				contentInsetAdjustmentBehavior="automatic"
				style={styles.sheet}
			>
				{repo && item && def && (
					<Host matchContents={{ vertical: true }} style={styles.month}>
						<DatePicker
							modifiers={[
								datePickerStyle("graphical"),
								labelsHidden(),
								tint(dark ? ACCENT.dark : ACCENT.light),
							]}
							onDateChange={(d) => setDue(repo, item, def, fromDate(d, false))}
							selection={toDate(day || todayISO())}
						/>
					</Host>
				)}
			</ScrollView>
		</>
	);
}

const styles = StyleSheet.create({
	sheet: { backgroundColor: C.background },
	content: { padding: GUTTER },
	month: { width: "100%" },
});
