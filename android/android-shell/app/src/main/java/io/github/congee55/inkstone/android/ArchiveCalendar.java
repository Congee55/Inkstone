// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

// Calendar retention selects only recovery-point receipts. Never deletes SAF files.
final class ArchiveCalendar {
    private ArchiveCalendar() {}
    static boolean due(LocalDate last, LocalDate today, String cadence) {
        if (last == null || today.isBefore(last)) return true;
        LocalDate next = "monthly".equals(cadence) ? last.plusMonths(1) :
                "weekly".equals(cadence) ? last.plusWeeks(1) : last.plusDays(1);
        return !today.isBefore(next);
    }
    private static long week(LocalDate d) { return Math.floorDiv(d.toEpochDay()+3,7); }
    static Set<Integer> retain(List<LocalDate> dates, LocalDate today) {
        List<Integer> order = new ArrayList<>();
        for (int i=0;i<dates.size();i++) order.add(i);
        order.sort(Comparator.<Integer,LocalDate>comparing(dates::get).reversed()
                .thenComparing(Comparator.reverseOrder()));
        Set<Long> days=new HashSet<>(),weeks=new HashSet<>(),months=new HashSet<>();
        Set<Integer> keep=new HashSet<>();
        for (int i:order) {
            LocalDate d=dates.get(i);
            long dayAgo=ChronoUnit.DAYS.between(d,today),weekAgo=week(today)-week(d);
            long monthAgo=ChronoUnit.MONTHS.between(YearMonth.from(d),YearMonth.from(today));
            boolean retain=keep.isEmpty() || d.isAfter(today);
            if(dayAgo>=0 && dayAgo<7 && days.add(d.toEpochDay())) retain=true;
            if(weekAgo>=0 && weekAgo<4 && weeks.add(week(d))) retain=true;
            if(monthAgo>=0 && monthAgo<12 && months.add(YearMonth.from(d).getLong(java.time.temporal.ChronoField.PROLEPTIC_MONTH))) retain=true;
            if(retain) keep.add(i);
        }
        return keep;
    }
}